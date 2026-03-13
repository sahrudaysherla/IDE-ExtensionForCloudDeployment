/**
 * Cluster Manager
 * 
 * High-level wrapper around @kubernetes/client-node for managing
 * kubeconfig loading, context switching, and namespace selection.
 */

import * as k8s from '@kubernetes/client-node';
import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';

/**
 * Cluster connection information for display in the sidebar.
 */
export interface ClusterInfo {
    name: string;
    context: string;
    server: string;
    namespace: string;
    isConnected: boolean;
}

/**
 * Manages Kubernetes cluster connections, context switching, and
 * provides a shared KubeConfig instance for use by other managers.
 */
export class ClusterManager {
    private kubeConfig: k8s.KubeConfig;
    private currentNamespace: string;
    private isConnected: boolean = false;

    private readonly _onDidChangeConnection = new vscode.EventEmitter<ClusterInfo | undefined>();
    public readonly onDidChangeConnection = this._onDidChangeConnection.event;

    constructor() {
        this.kubeConfig = new k8s.KubeConfig();
        this.currentNamespace = 'default';
    }

    /**
     * Connects to a Kubernetes cluster by loading the kubeconfig.
     * Tries a custom path first (from settings), then falls back to default location.
     */
    async connect(kubeconfigPath?: string): Promise<void> {
        try {
            if (kubeconfigPath && fs.existsSync(kubeconfigPath)) {
                this.kubeConfig.loadFromFile(kubeconfigPath);
            } else {
                const configSetting = vscode.workspace
                    .getConfiguration('cloudDeploy')
                    .get<string>('kubeconfigPath');

                if (configSetting && fs.existsSync(configSetting)) {
                    this.kubeConfig.loadFromFile(configSetting);
                } else {
                    // Fall back to default kubeconfig location
                    const defaultPath = path.join(os.homedir(), '.kube', 'config');
                    if (fs.existsSync(defaultPath)) {
                        this.kubeConfig.loadFromFile(defaultPath);
                    } else {
                        // Try in-cluster config (for running inside K8s)
                        this.kubeConfig.loadFromCluster();
                    }
                }
            }

            // Set default namespace from config
            const defaultNs = vscode.workspace
                .getConfiguration('cloudDeploy')
                .get<string>('defaultNamespace', 'default');
            this.currentNamespace = defaultNs;

            this.isConnected = true;
            this._onDidChangeConnection.fire(this.getClusterInfo());

            vscode.window.showInformationMessage(
                `Connected to Kubernetes cluster: ${this.getCurrentContextName()}`
            );
        } catch (error) {
            this.isConnected = false;
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to connect to cluster: ${message}`);
        }
    }

    /**
     * Disconnects from the current cluster.
     */
    disconnect(): void {
        this.kubeConfig = new k8s.KubeConfig();
        this.isConnected = false;
        this._onDidChangeConnection.fire(undefined);
    }

    /**
     * Returns the underlying KubeConfig for use by other managers.
     */
    getKubeConfig(): k8s.KubeConfig {
        return this.kubeConfig;
    }

    /**
     * Returns the Core V1 API client for pod/namespace operations.
     */
    getCoreApi(): k8s.CoreV1Api {
        return this.kubeConfig.makeApiClient(k8s.CoreV1Api);
    }

    /**
     * Returns the Apps V1 API client for deployment operations.
     */
    getAppsApi(): k8s.AppsV1Api {
        return this.kubeConfig.makeApiClient(k8s.AppsV1Api);
    }

    /**
     * Returns the current Kubernetes context name.
     */
    getCurrentContextName(): string {
        return this.kubeConfig.getCurrentContext();
    }

    /**
     * Lists all available Kubernetes contexts from the kubeconfig.
     */
    listContexts(): k8s.Context[] {
        return this.kubeConfig.getContexts();
    }

    /**
     * Switches to a different Kubernetes context.
     */
    async switchContext(contextName: string): Promise<void> {
        this.kubeConfig.setCurrentContext(contextName);
        this.isConnected = true;

        // Reset namespace to default for the new context
        const contextObj = this.kubeConfig.getContextObject(contextName);
        this.currentNamespace = contextObj?.namespace || 'default';

        this._onDidChangeConnection.fire(this.getClusterInfo());

        vscode.window.showInformationMessage(
            `Switched to context: ${contextName}`
        );
    }

    /**
     * Prompts the user to select a context from available contexts.
     */
    async promptSwitchContext(): Promise<void> {
        const contexts = this.listContexts();
        if (contexts.length === 0) {
            vscode.window.showWarningMessage('No Kubernetes contexts found in kubeconfig');
            return;
        }

        const currentCtx = this.getCurrentContextName();
        const selected = await vscode.window.showQuickPick(
            contexts.map(ctx => ({
                label: ctx.name === currentCtx ? `$(check) ${ctx.name}` : ctx.name,
                description: ctx.cluster,
                detail: ctx.namespace ? `Namespace: ${ctx.namespace}` : undefined,
                contextName: ctx.name
            })),
            {
                placeHolder: 'Select a Kubernetes context',
                title: 'Switch Kubernetes Context'
            }
        );

        if (selected) {
            await this.switchContext(selected.contextName);
        }
    }

    /**
     * Lists all namespaces in the current cluster.
     */
    async listNamespaces(): Promise<string[]> {
        try {
            const coreApi = this.getCoreApi();
            const response = await coreApi.listNamespace();
            return response.body.items
                .map(ns => ns.metadata?.name)
                .filter((name): name is string => !!name)
                .sort();
        } catch (error) {
            console.error('Failed to list namespaces:', error);
            return ['default'];
        }
    }

    /**
     * Returns the currently selected namespace.
     */
    getCurrentNamespace(): string {
        return this.currentNamespace;
    }

    /**
     * Sets the active namespace.
     */
    setNamespace(namespace: string): void {
        this.currentNamespace = namespace;
        this._onDidChangeConnection.fire(this.getClusterInfo());
    }

    /**
     * Returns cluster connection info for display.
     */
    getClusterInfo(): ClusterInfo | undefined {
        if (!this.isConnected) {
            return undefined;
        }

        const currentContext = this.kubeConfig.getCurrentContext();
        const cluster = this.kubeConfig.getCurrentCluster();

        return {
            name: cluster?.name || 'Unknown',
            context: currentContext,
            server: cluster?.server || 'Unknown',
            namespace: this.currentNamespace,
            isConnected: this.isConnected
        };
    }

    /**
     * Checks if we're currently connected to a cluster.
     */
    isClusterConnected(): boolean {
        return this.isConnected;
    }

    dispose(): void {
        this._onDidChangeConnection.dispose();
    }
}
