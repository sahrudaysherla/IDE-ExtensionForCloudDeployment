/**
 * Cloud Deploy - VS Code Extension Entry Point
 * 
 * Registers all commands, initializes the sidebar webview provider,
 * sets up the Kubernetes client layer, and manages extension lifecycle.
 */

import * as vscode from 'vscode';
import { AuthManager } from './auth/authManager';
import { ClusterManager } from './kubernetes/clusterManager';
import { PodManager } from './kubernetes/podManager';
import { DeploymentManager } from './kubernetes/deploymentManager';
import { EnvManager } from './kubernetes/envManager';
import { ShellExecutor } from './kubernetes/shellExecutor';
import { SidebarProvider } from './views/sidebarProvider';
import { MessageHandler } from './views/messageHandler';

/** Shared instances for the extension lifecycle. */
let clusterManager: ClusterManager;
let podManager: PodManager;
let deploymentManager: DeploymentManager;
let envManager: EnvManager;
let shellExecutor: ShellExecutor;
let authManager: AuthManager;
let sidebarProvider: SidebarProvider;

/** Auto-refresh timer handle */
let refreshInterval: NodeJS.Timeout | undefined;

/**
 * Called when the extension is activated.
 * Initializes all managers, registers commands and views.
 */
export function activate(context: vscode.ExtensionContext): void {
    console.log('Cloud Deploy extension is now active');

    // ─── Initialize Managers ────────────────────────────────
    authManager = new AuthManager(context);
    clusterManager = new ClusterManager();
    podManager = new PodManager(clusterManager);
    deploymentManager = new DeploymentManager(clusterManager);
    envManager = new EnvManager(clusterManager);
    shellExecutor = new ShellExecutor(clusterManager, podManager);

    // ─── Initialize Message Handler & Sidebar ────────────────
    const messageHandler = new MessageHandler(
        authManager,
        clusterManager,
        podManager,
        deploymentManager,
        envManager,
        shellExecutor
    );

    sidebarProvider = new SidebarProvider(context.extensionUri, messageHandler);

    // ─── Register Views ──────────────────────────────────────
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            SidebarProvider.viewType,
            sidebarProvider,
            {
                webviewOptions: {
                    retainContextWhenHidden: true
                }
            }
        )
    );

    // ─── Register Commands ───────────────────────────────────

    // Authentication
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.authenticate', async () => {
            await authManager.authenticate();
        })
    );

    // Deploy
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.deploy', async () => {
            if (!clusterManager.isClusterConnected()) {
                const action = await vscode.window.showWarningMessage(
                    'Not connected to a Kubernetes cluster.',
                    'Connect'
                );
                if (action === 'Connect') {
                    await clusterManager.connect();
                }
                return;
            }

            // Prompt for deployment details via QuickPick
            const name = await vscode.window.showInputBox({
                prompt: 'Enter microservice name',
                placeHolder: 'my-service'
            });
            if (!name) { return; }

            const image = await vscode.window.showInputBox({
                prompt: 'Enter container image',
                placeHolder: 'nginx:latest'
            });
            if (!image) { return; }

            const replicasStr = await vscode.window.showInputBox({
                prompt: 'Number of replicas',
                value: '1'
            });
            const replicas = parseInt(replicasStr || '1');

            const portStr = await vscode.window.showInputBox({
                prompt: 'Container port',
                value: '80'
            });
            const port = parseInt(portStr || '80');

            await deploymentManager.deploy({ name, image, replicas, port });
        })
    );

    // View Logs
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.viewLogs', async () => {
            if (!clusterManager.isClusterConnected()) {
                vscode.window.showWarningMessage('Not connected to a cluster');
                return;
            }

            const pods = await podManager.listPods();
            const selected = await vscode.window.showQuickPick(
                pods.map(p => ({
                    label: `${p.phase === 'Running' ? '🟢' : '🔴'} ${p.name}`,
                    description: `${p.status} | ${p.age}`,
                    podName: p.name
                })),
                { placeHolder: 'Select a pod to view logs' }
            );

            if (selected) {
                const logs = await podManager.getPodLogs(selected.podName);
                const doc = await vscode.workspace.openTextDocument({
                    content: logs,
                    language: 'log'
                });
                await vscode.window.showTextDocument(doc, { preview: true });
            }
        })
    );

    // Exec Shell
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.execShell', async () => {
            if (!clusterManager.isClusterConnected()) {
                vscode.window.showWarningMessage('Not connected to a cluster');
                return;
            }
            await shellExecutor.promptExecShell();
        })
    );

    // Manage Env Vars
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.manageEnvVars', async () => {
            if (!clusterManager.isClusterConnected()) {
                vscode.window.showWarningMessage('Not connected to a cluster');
                return;
            }

            const deployments = await deploymentManager.listDeployments();
            const selected = await vscode.window.showQuickPick(
                deployments.map(d => ({
                    label: d.name,
                    description: `${d.readyReplicas}/${d.replicas} ready`,
                    deploymentName: d.name
                })),
                { placeHolder: 'Select a deployment to manage env vars' }
            );

            if (selected) {
                const envVars = await envManager.getEnvVars(selected.deploymentName);
                const items = envVars.map(e => `${e.name}=${e.value}`);

                const action = await vscode.window.showQuickPick(
                    ['Add new variable', ...items],
                    { placeHolder: `Environment variables for ${selected.deploymentName}` }
                );

                if (action === 'Add new variable') {
                    const key = await vscode.window.showInputBox({ prompt: 'Variable name' });
                    if (!key) { return; }
                    const value = await vscode.window.showInputBox({ prompt: `Value for ${key}` });
                    if (value === undefined) { return; }
                    await envManager.setEnvVar(selected.deploymentName, key, value);
                }
            }
        })
    );

    // Refresh Pods
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.refreshPods', async () => {
            if (clusterManager.isClusterConnected()) {
                const pods = await podManager.listPods();
                sidebarProvider.postMessage({ type: 'pods', payload: pods });
            }
        })
    );

    // Switch Context
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.switchContext', async () => {
            await clusterManager.promptSwitchContext();
        })
    );

    // Disconnect
    context.subscriptions.push(
        vscode.commands.registerCommand('cloudDeploy.disconnect', () => {
            clusterManager.disconnect();
            vscode.window.showInformationMessage('Disconnected from Kubernetes cluster');
        })
    );

    // ─── Auto-Refresh ────────────────────────────────────────
    const autoRefreshMs = vscode.workspace
        .getConfiguration('cloudDeploy')
        .get<number>('autoRefreshInterval', 10000);

    if (autoRefreshMs > 0) {
        refreshInterval = setInterval(async () => {
            if (clusterManager.isClusterConnected()) {
                try {
                    const pods = await podManager.listPods();
                    sidebarProvider.postMessage({ type: 'pods', payload: pods });
                } catch {
                    // Silently handle refresh errors
                }
            }
        }, autoRefreshMs);
    }

    // ─── Listen for Connection Changes ───────────────────────
    clusterManager.onDidChangeConnection((info) => {
        if (info) {
            sidebarProvider.postMessage({ type: 'clusterInfo', payload: info });
        } else {
            sidebarProvider.postMessage({ type: 'disconnected', payload: null });
        }
    });

    // ─── Disposables ─────────────────────────────────────────
    context.subscriptions.push({
        dispose: () => {
            if (refreshInterval) {
                clearInterval(refreshInterval);
            }
            authManager.dispose();
            clusterManager.dispose();
            podManager.dispose();
            shellExecutor.dispose();
        }
    });
}

/**
 * Called when the extension is deactivated.
 * Cleans up all resources.
 */
export function deactivate(): void {
    if (refreshInterval) {
        clearInterval(refreshInterval);
    }
    podManager?.dispose();
    shellExecutor?.dispose();
    clusterManager?.dispose();
    authManager?.dispose();
    console.log('Cloud Deploy extension deactivated');
}
