/**
 * Pod Manager
 * 
 * Handles Kubernetes pod operations including listing, details retrieval,
 * log streaming with real-time follow support, and pod lifecycle management.
 */

import * as k8s from '@kubernetes/client-node';
import * as vscode from 'vscode';
import { ClusterManager } from './clusterManager';
import { Readable } from 'stream';

/**
 * Structured pod information for display.
 */
export interface PodInfo {
    name: string;
    namespace: string;
    status: string;
    phase: string;
    restarts: number;
    age: string;
    containers: ContainerInfo[];
    nodeName: string;
    podIP: string;
    labels: Record<string, string>;
}

/**
 * Container information within a pod.
 */
export interface ContainerInfo {
    name: string;
    image: string;
    ready: boolean;
    restartCount: number;
    state: string;
    ports: number[];
}

/**
 * Options for log streaming.
 */
export interface LogOptions {
    follow?: boolean;
    tailLines?: number;
    container?: string;
    sinceSeconds?: number;
    timestamps?: boolean;
}

/**
 * Manages pod operations and provides real-time log streaming.
 */
export class PodManager {
    private activeLogStreams: Map<string, AbortController> = new Map();
    private readonly _onDidChangePods = new vscode.EventEmitter<PodInfo[]>();
    public readonly onDidChangePods = this._onDidChangePods.event;

    constructor(private readonly clusterManager: ClusterManager) {}

    /**
     * Lists all pods in the current namespace with structured information.
     */
    async listPods(namespace?: string): Promise<PodInfo[]> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();

        try {
            const response = await coreApi.listNamespacedPod(ns);
            const pods = response.body.items.map(pod => this.mapPodToInfo(pod));
            this._onDidChangePods.fire(pods);
            return pods;
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to list pods in namespace '${ns}': ${message}`);
        }
    }

    /**
     * Gets detailed information about a specific pod.
     */
    async getPodDetails(name: string, namespace?: string): Promise<PodInfo> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();

        try {
            const response = await coreApi.readNamespacedPod(name, ns);
            return this.mapPodToInfo(response.body);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to get pod '${name}': ${message}`);
        }
    }

    /**
     * Retrieves pod logs with optional streaming (follow mode).
     * Returns log content as a string for non-follow mode,
     * or sets up a streaming callback for follow mode.
     */
    async getPodLogs(
        podName: string,
        options: LogOptions = {},
        onLogChunk?: (chunk: string) => void
    ): Promise<string> {
        const namespace = this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();
        const tailLines = options.tailLines ||
            vscode.workspace.getConfiguration('cloudDeploy').get<number>('logTailLines', 500);

        try {
            if (options.follow && onLogChunk) {
                // Streaming mode: use the Log API for real-time log following
                const logApi = new k8s.Log(this.clusterManager.getKubeConfig());
                const logStream = new Readable({
                    read() {}
                });

                // Cancel any existing stream for this pod
                this.stopLogStream(podName);

                const abortController = new AbortController();
                this.activeLogStreams.set(podName, abortController);

                logStream.on('data', (chunk: Buffer) => {
                    onLogChunk(chunk.toString('utf-8'));
                });

                logStream.on('error', (err: Error) => {
                    if (!abortController.signal.aborted) {
                        onLogChunk(`\n[Error: ${err.message}]\n`);
                    }
                });

                await logApi.log(
                    namespace,
                    podName,
                    options.container || undefined,
                    logStream,
                    {
                        follow: true,
                        tailLines: tailLines,
                        timestamps: options.timestamps ?? true
                    }
                );

                return '[Streaming logs...]';
            } else {
                // One-shot mode: fetch all logs at once
                const response = await coreApi.readNamespacedPodLog(
                    podName,
                    namespace,
                    options.container,
                    options.follow,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    options.sinceSeconds,
                    tailLines,
                    options.timestamps ?? true
                );
                return response.body;
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to get logs for pod '${podName}': ${message}`);
        }
    }

    /**
     * Stops an active log stream for a specific pod.
     */
    stopLogStream(podName: string): void {
        const controller = this.activeLogStreams.get(podName);
        if (controller) {
            controller.abort();
            this.activeLogStreams.delete(podName);
        }
    }

    /**
     * Stops all active log streams.
     */
    stopAllLogStreams(): void {
        for (const [podName, controller] of this.activeLogStreams) {
            controller.abort();
        }
        this.activeLogStreams.clear();
    }

    /**
     * Deletes a pod by name.
     */
    async deletePod(name: string, namespace?: string): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();

        const confirm = await vscode.window.showWarningMessage(
            `Are you sure you want to delete pod '${name}'?`,
            { modal: true },
            'Delete'
        );

        if (confirm !== 'Delete') {
            return;
        }

        try {
            await coreApi.deleteNamespacedPod(name, ns);
            vscode.window.showInformationMessage(`Pod '${name}' deleted successfully`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to delete pod '${name}': ${message}`);
        }
    }

    /**
     * Maps a raw K8s pod object to our structured PodInfo interface.
     */
    private mapPodToInfo(pod: k8s.V1Pod): PodInfo {
        const status = pod.status;
        const containers = pod.spec?.containers || [];
        const containerStatuses = status?.containerStatuses || [];

        const containerInfos: ContainerInfo[] = containers.map(container => {
            const containerStatus = containerStatuses.find(cs => cs.name === container.name);
            let state = 'unknown';

            if (containerStatus?.state?.running) {
                state = 'running';
            } else if (containerStatus?.state?.waiting) {
                state = `waiting: ${containerStatus.state.waiting.reason || 'unknown'}`;
            } else if (containerStatus?.state?.terminated) {
                state = `terminated: ${containerStatus.state.terminated.reason || 'unknown'}`;
            }

            return {
                name: container.name,
                image: container.image || 'unknown',
                ready: containerStatus?.ready || false,
                restartCount: containerStatus?.restartCount || 0,
                state,
                ports: container.ports?.map(p => p.containerPort) || []
            };
        });

        const totalRestarts = containerInfos.reduce((sum, c) => sum + c.restartCount, 0);
        const creationTime = pod.metadata?.creationTimestamp;
        const age = creationTime ? this.formatAge(new Date(creationTime)) : 'unknown';

        return {
            name: pod.metadata?.name || 'unknown',
            namespace: pod.metadata?.namespace || 'default',
            status: this.getPodStatusText(pod),
            phase: status?.phase || 'Unknown',
            restarts: totalRestarts,
            age,
            containers: containerInfos,
            nodeName: pod.spec?.nodeName || 'unassigned',
            podIP: status?.podIP || 'none',
            labels: pod.metadata?.labels || {}
        };
    }

    /**
     * Returns a human-readable status string for a pod.
     */
    private getPodStatusText(pod: k8s.V1Pod): string {
        const status = pod.status;
        if (!status) { return 'Unknown'; }

        // Check for init container issues
        const initStatuses = status.initContainerStatuses || [];
        for (const initStatus of initStatuses) {
            if (initStatus.state?.waiting) {
                return `Init:${initStatus.state.waiting.reason || 'Waiting'}`;
            }
        }

        // Check container statuses
        const containerStatuses = status.containerStatuses || [];
        for (const cs of containerStatuses) {
            if (cs.state?.waiting?.reason) {
                return cs.state.waiting.reason;
            }
            if (cs.state?.terminated?.reason) {
                return cs.state.terminated.reason;
            }
        }

        return status.phase || 'Unknown';
    }

    /**
     * Formats a timestamp to a human-readable age (e.g., "2h", "3d", "5m").
     */
    private formatAge(creationDate: Date): string {
        const now = Date.now();
        const diff = now - creationDate.getTime();
        const seconds = Math.floor(diff / 1000);
        const minutes = Math.floor(seconds / 60);
        const hours = Math.floor(minutes / 60);
        const days = Math.floor(hours / 24);

        if (days > 0) { return `${days}d`; }
        if (hours > 0) { return `${hours}h`; }
        if (minutes > 0) { return `${minutes}m`; }
        return `${seconds}s`;
    }

    dispose(): void {
        this.stopAllLogStreams();
        this._onDidChangePods.dispose();
    }
}
