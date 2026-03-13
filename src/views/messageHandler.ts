/**
 * Message Handler
 * 
 * Routes messages from the sidebar webview to the appropriate
 * manager modules and returns results back to the webview.
 */

import * as vscode from 'vscode';
import { AuthManager } from '../auth/authManager';
import { ClusterManager } from '../kubernetes/clusterManager';
import { PodManager } from '../kubernetes/podManager';
import { DeploymentManager, DeployConfig } from '../kubernetes/deploymentManager';
import { EnvManager } from '../kubernetes/envManager';
import { ShellExecutor } from '../kubernetes/shellExecutor';

/**
 * Message types sent from the webview to the extension host.
 */
export interface WebviewMessage {
    type: string;
    payload?: any;
}

/**
 * Response sent back to the webview.
 */
export interface WebviewResponse {
    type: string;
    payload: any;
    error?: string;
}

/**
 * Processes messages from the webview and dispatches to appropriate managers.
 */
export class MessageHandler {
    constructor(
        private readonly authManager: AuthManager,
        private readonly clusterManager: ClusterManager,
        private readonly podManager: PodManager,
        private readonly deploymentManager: DeploymentManager,
        private readonly envManager: EnvManager,
        private readonly shellExecutor: ShellExecutor
    ) {}

    /**
     * Handles an incoming message from the webview.
     * Returns a response object to post back to the webview.
     */
    async handleMessage(
        message: WebviewMessage,
        webview: vscode.Webview
    ): Promise<WebviewResponse | undefined> {
        try {
            switch (message.type) {
                // ─── Connection ─────────────────────────────
                case 'connect':
                    await this.clusterManager.connect(message.payload?.kubeconfigPath);
                    return {
                        type: 'clusterInfo',
                        payload: this.clusterManager.getClusterInfo()
                    };

                case 'disconnect':
                    this.clusterManager.disconnect();
                    return { type: 'disconnected', payload: null };

                case 'getClusterInfo':
                    return {
                        type: 'clusterInfo',
                        payload: this.clusterManager.getClusterInfo()
                    };

                case 'getContexts':
                    return {
                        type: 'contexts',
                        payload: this.clusterManager.listContexts().map(c => ({
                            name: c.name,
                            cluster: c.cluster,
                            namespace: c.namespace,
                            isCurrent: c.name === this.clusterManager.getCurrentContextName()
                        }))
                    };

                case 'switchContext':
                    await this.clusterManager.switchContext(message.payload.context);
                    return {
                        type: 'clusterInfo',
                        payload: this.clusterManager.getClusterInfo()
                    };

                // ─── Namespaces ─────────────────────────────
                case 'getNamespaces':
                    const namespaces = await this.clusterManager.listNamespaces();
                    return {
                        type: 'namespaces',
                        payload: {
                            namespaces,
                            current: this.clusterManager.getCurrentNamespace()
                        }
                    };

                case 'setNamespace':
                    this.clusterManager.setNamespace(message.payload.namespace);
                    return {
                        type: 'namespaceChanged',
                        payload: { namespace: message.payload.namespace }
                    };

                // ─── Pods ────────────────────────────────────
                case 'listPods':
                    const pods = await this.podManager.listPods();
                    return { type: 'pods', payload: pods };

                case 'getPodDetails':
                    const details = await this.podManager.getPodDetails(message.payload.name);
                    return { type: 'podDetails', payload: details };

                case 'deletePod':
                    await this.podManager.deletePod(message.payload.name);
                    return { type: 'podDeleted', payload: { name: message.payload.name } };

                // ─── Logs ────────────────────────────────────
                case 'getPodLogs':
                    if (message.payload.follow) {
                        // Streaming mode: send chunks as they arrive
                        await this.podManager.getPodLogs(
                            message.payload.podName,
                            {
                                follow: true,
                                container: message.payload.container,
                                tailLines: message.payload.tailLines,
                                timestamps: message.payload.timestamps ?? true
                            },
                            (chunk: string) => {
                                webview.postMessage({
                                    type: 'logChunk',
                                    payload: {
                                        podName: message.payload.podName,
                                        chunk
                                    }
                                });
                            }
                        );
                        return { type: 'logStreamStarted', payload: { podName: message.payload.podName } };
                    } else {
                        const logs = await this.podManager.getPodLogs(
                            message.payload.podName,
                            {
                                container: message.payload.container,
                                tailLines: message.payload.tailLines,
                                timestamps: message.payload.timestamps ?? true
                            }
                        );
                        return {
                            type: 'podLogs',
                            payload: { podName: message.payload.podName, logs }
                        };
                    }

                case 'stopLogStream':
                    this.podManager.stopLogStream(message.payload.podName);
                    return { type: 'logStreamStopped', payload: { podName: message.payload.podName } };

                // ─── Deployments ────────────────────────────
                case 'listDeployments':
                    const deployments = await this.deploymentManager.listDeployments();
                    return { type: 'deployments', payload: deployments };

                case 'deploy':
                    const config: DeployConfig = message.payload;
                    await this.deploymentManager.deploy(config);
                    const updatedDeployments = await this.deploymentManager.listDeployments();
                    return { type: 'deployments', payload: updatedDeployments };

                case 'scaleDeployment':
                    await this.deploymentManager.scaleDeployment(
                        message.payload.name,
                        message.payload.replicas
                    );
                    return {
                        type: 'deploymentScaled',
                        payload: {
                            name: message.payload.name,
                            replicas: message.payload.replicas
                        }
                    };

                case 'rollbackDeployment':
                    await this.deploymentManager.rollbackDeployment(message.payload.name);
                    return {
                        type: 'deploymentRolledBack',
                        payload: { name: message.payload.name }
                    };

                case 'deleteDeployment':
                    await this.deploymentManager.deleteDeployment(message.payload.name);
                    return {
                        type: 'deploymentDeleted',
                        payload: { name: message.payload.name }
                    };

                case 'deployManifest': {
                    const fileUri = await vscode.window.showOpenDialog({
                        canSelectFiles: true,
                        canSelectFolders: false,
                        canSelectMany: false,
                        filters: {
                            'YAML Files': ['yaml', 'yml'],
                            'All Files': ['*']
                        },
                        title: 'Select Kubernetes Manifest'
                    });

                    if (fileUri && fileUri.length > 0) {
                        await this.deploymentManager.deployFromManifest(fileUri[0].fsPath);
                        const deps = await this.deploymentManager.listDeployments();
                        return { type: 'deployments', payload: deps };
                    }
                    return undefined;
                }

                // ─── Env Vars ───────────────────────────────
                case 'getEnvVars':
                    const envVars = await this.envManager.getEnvVars(message.payload.deployment);
                    return {
                        type: 'envVars',
                        payload: {
                            deployment: message.payload.deployment,
                            envVars
                        }
                    };

                case 'setEnvVar':
                    await this.envManager.setEnvVar(
                        message.payload.deployment,
                        message.payload.key,
                        message.payload.value
                    );
                    const updatedEnvVars = await this.envManager.getEnvVars(
                        message.payload.deployment
                    );
                    return {
                        type: 'envVars',
                        payload: {
                            deployment: message.payload.deployment,
                            envVars: updatedEnvVars
                        }
                    };

                case 'deleteEnvVar':
                    await this.envManager.deleteEnvVar(
                        message.payload.deployment,
                        message.payload.key
                    );
                    return {
                        type: 'envVarDeleted',
                        payload: {
                            deployment: message.payload.deployment,
                            key: message.payload.key
                        }
                    };

                case 'listConfigMaps':
                    const configMaps = await this.envManager.listConfigMaps();
                    return { type: 'configMaps', payload: configMaps };

                case 'listSecrets':
                    const secrets = await this.envManager.listSecrets();
                    return { type: 'secrets', payload: secrets };

                // ─── Shell ──────────────────────────────────
                case 'execShell':
                    await this.shellExecutor.execShell(
                        message.payload.podName,
                        message.payload.container
                    );
                    return { type: 'shellOpened', payload: { podName: message.payload.podName } };

                // ─── Auth ───────────────────────────────────
                case 'authenticate':
                    const success = await this.authManager.authenticate(message.payload?.provider);
                    return { type: 'authResult', payload: { success } };

                case 'getAuthStatus':
                    const provider = await this.authManager.getAuthenticatedProvider();
                    return {
                        type: 'authStatus',
                        payload: { authenticated: !!provider, provider }
                    };

                case 'logout':
                    if (message.payload?.provider) {
                        await this.authManager.logout(message.payload.provider);
                    } else {
                        await this.authManager.logoutAll();
                    }
                    return { type: 'loggedOut', payload: null };

                default:
                    console.warn(`Unknown message type: ${message.type}`);
                    return {
                        type: 'error',
                        payload: null,
                        error: `Unknown message type: ${message.type}`
                    };
            }
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            return {
                type: 'error',
                payload: { originalType: message.type },
                error: errorMessage
            };
        }
    }
}
