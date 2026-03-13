/**
 * Shell Executor
 * 
 * Provides interactive shell access to containers within pods using
 * VS Code's Pseudoterminal API and the Kubernetes Exec API.
 */

import * as k8s from '@kubernetes/client-node';
import * as vscode from 'vscode';
import { ClusterManager } from './clusterManager';
import { PodManager, PodInfo } from './podManager';
import * as net from 'net';

/**
 * Manages shell execution sessions in Kubernetes containers.
 * Creates VS Code terminal instances backed by K8s exec sessions.
 */
export class ShellExecutor {
    private activeTerminals: Map<string, vscode.Terminal> = new Map();

    constructor(
        private readonly clusterManager: ClusterManager,
        private readonly podManager: PodManager
    ) {}

    /**
     * Opens an interactive shell session in a container.
     * If the pod has multiple containers, prompts the user to select one.
     */
    async execShell(podName: string, containerName?: string, namespace?: string): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();

        try {
            // Get pod details to list containers
            const podInfo = await this.podManager.getPodDetails(podName, ns);

            if (!containerName && podInfo.containers.length > 1) {
                // Prompt user to choose a container
                const selected = await vscode.window.showQuickPick(
                    podInfo.containers.map(c => ({
                        label: c.name,
                        description: `${c.image} (${c.state})`,
                        containerName: c.name
                    })),
                    {
                        placeHolder: 'Select a container to exec into',
                        title: `Containers in ${podName}`
                    }
                );

                if (!selected) {
                    return;
                }
                containerName = selected.containerName;
            } else if (!containerName) {
                containerName = podInfo.containers[0]?.name;
            }

            if (!containerName) {
                vscode.window.showErrorMessage('No containers found in pod');
                return;
            }

            // Get configured shell
            const shell = vscode.workspace
                .getConfiguration('cloudDeploy')
                .get<string>('defaultShell', '/bin/sh');

            // Create a terminal key for tracking
            const terminalKey = `${ns}/${podName}/${containerName}`;

            // Close existing terminal if any
            const existingTerminal = this.activeTerminals.get(terminalKey);
            if (existingTerminal) {
                existingTerminal.dispose();
                this.activeTerminals.delete(terminalKey);
            }

            // Create a VS Code Pseudoterminal backed by K8s exec
            const pty = new K8sExecPseudoterminal(
                this.clusterManager,
                podName,
                containerName,
                ns,
                shell
            );

            const terminal = vscode.window.createTerminal({
                name: `☸ ${podName}/${containerName}`,
                pty
            });

            this.activeTerminals.set(terminalKey, terminal);
            terminal.show();

            // Clean up on terminal close
            vscode.window.onDidCloseTerminal(closedTerminal => {
                if (closedTerminal === terminal) {
                    this.activeTerminals.delete(terminalKey);
                    pty.dispose();
                }
            });

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            vscode.window.showErrorMessage(
                `Failed to exec into ${podName}: ${message}`
            );
        }
    }

    /**
     * Prompts user to select a pod and opens a shell session.
     */
    async promptExecShell(): Promise<void> {
        try {
            const pods = await this.podManager.listPods();
            const runningPods = pods.filter(p => p.phase === 'Running');

            if (runningPods.length === 0) {
                vscode.window.showWarningMessage('No running pods found');
                return;
            }

            const selected = await vscode.window.showQuickPick(
                runningPods.map(p => ({
                    label: `$(terminal) ${p.name}`,
                    description: `${p.status} | ${p.containers.length} container(s) | ${p.age}`,
                    detail: p.containers.map(c => `  ${c.name}: ${c.image}`).join('\n'),
                    podName: p.name
                })),
                {
                    placeHolder: 'Select a pod to exec into',
                    title: 'Execute Shell in Container'
                }
            );

            if (selected) {
                await this.execShell(selected.podName);
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            vscode.window.showErrorMessage(`Failed to list pods: ${message}`);
        }
    }

    /**
     * Closes all active terminal sessions.
     */
    closeAllSessions(): void {
        for (const [key, terminal] of this.activeTerminals) {
            terminal.dispose();
        }
        this.activeTerminals.clear();
    }

    dispose(): void {
        this.closeAllSessions();
    }
}

/**
 * VS Code Pseudoterminal implementation that pipes I/O to a Kubernetes
 * exec session, providing an interactive shell within a container.
 */
class K8sExecPseudoterminal implements vscode.Pseudoterminal {
    private writeEmitter = new vscode.EventEmitter<string>();
    private closeEmitter = new vscode.EventEmitter<number>();

    onDidWrite = this.writeEmitter.event;
    onDidClose = this.closeEmitter.event;

    private webSocket: any;
    private exec: k8s.Exec;
    private isConnected = false;

    constructor(
        private readonly clusterManager: ClusterManager,
        private readonly podName: string,
        private readonly containerName: string,
        private readonly namespace: string,
        private readonly shell: string
    ) {
        this.exec = new k8s.Exec(this.clusterManager.getKubeConfig());
    }

    /**
     * Called when the terminal is opened. Establishes the K8s exec session.
     */
    async open(): Promise<void> {
        this.writeEmitter.fire(
            `\x1b[33mConnecting to ${this.podName}/${this.containerName}...\x1b[0m\r\n`
        );

        try {
            this.webSocket = await this.exec.exec(
                this.namespace,
                this.podName,
                this.containerName,
                [this.shell],
                process.stdout as any,
                process.stderr as any,
                process.stdin as any,
                true, // tty
                (status: k8s.V1Status) => {
                    const exitCode = status.status === 'Success' ? 0 : 1;
                    this.writeEmitter.fire(
                        `\r\n\x1b[33mSession ended (exit code: ${exitCode})\x1b[0m\r\n`
                    );
                    this.closeEmitter.fire(exitCode);
                }
            );

            this.isConnected = true;

            // Override the stdout handler to write to our terminal
            if (this.webSocket) {
                this.webSocket.on('message', (data: Buffer) => {
                    // K8s exec protocol: first byte is the stream channel
                    // Channel 1 = stdout, Channel 2 = stderr
                    const channel = data[0];
                    const output = data.slice(1).toString('utf-8');

                    if (channel === 1 || channel === 2) {
                        this.writeEmitter.fire(output);
                    }
                });

                this.webSocket.on('close', () => {
                    this.isConnected = false;
                    this.writeEmitter.fire(
                        '\r\n\x1b[33mConnection closed\x1b[0m\r\n'
                    );
                    this.closeEmitter.fire(0);
                });

                this.webSocket.on('error', (err: Error) => {
                    this.writeEmitter.fire(
                        `\r\n\x1b[31mError: ${err.message}\x1b[0m\r\n`
                    );
                });
            }

            this.writeEmitter.fire(
                `\x1b[32mConnected to ${this.podName}/${this.containerName}\x1b[0m\r\n\r\n`
            );

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.writeEmitter.fire(
                `\x1b[31mFailed to connect: ${message}\x1b[0m\r\n`
            );
            this.closeEmitter.fire(1);
        }
    }

    /**
     * Called when the user types in the terminal. Forwards input to the K8s exec session.
     */
    handleInput(data: string): void {
        if (this.isConnected && this.webSocket) {
            // K8s exec protocol: channel 0 = stdin
            const buffer = Buffer.alloc(data.length + 1);
            buffer[0] = 0; // stdin channel
            buffer.write(data, 1);

            try {
                this.webSocket.send(buffer);
            } catch (error) {
                // Connection may have dropped
                this.writeEmitter.fire(
                    '\r\n\x1b[31mConnection lost\x1b[0m\r\n'
                );
                this.closeEmitter.fire(1);
            }
        }
    }

    /**
     * Called when the terminal is closed. Cleans up the WebSocket connection.
     */
    close(): void {
        this.dispose();
    }

    dispose(): void {
        this.isConnected = false;
        if (this.webSocket) {
            try {
                this.webSocket.close();
            } catch {
                // Already closed
            }
        }
        this.writeEmitter.dispose();
        this.closeEmitter.dispose();
    }
}
