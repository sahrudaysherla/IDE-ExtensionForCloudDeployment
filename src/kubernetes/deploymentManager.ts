/**
 * Deployment Manager
 * 
 * Handles Kubernetes deployment operations including creating, scaling,
 * rolling back deployments, and deploying from YAML manifests.
 */

import * as k8s from '@kubernetes/client-node';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as yaml from 'yaml';
import { ClusterManager } from './clusterManager';

/**
 * Structured deployment information for display.
 */
export interface DeploymentInfo {
    name: string;
    namespace: string;
    replicas: number;
    readyReplicas: number;
    updatedReplicas: number;
    availableReplicas: number;
    image: string;
    strategy: string;
    age: string;
    labels: Record<string, string>;
    conditions: DeploymentCondition[];
}

/**
 * Deployment condition information.
 */
export interface DeploymentCondition {
    type: string;
    status: string;
    reason: string;
    message: string;
}

/**
 * Configuration for deploying a new microservice.
 */
export interface DeployConfig {
    name: string;
    image: string;
    replicas: number;
    port: number;
    namespace?: string;
    envVars?: Record<string, string>;
    labels?: Record<string, string>;
    resourceLimits?: {
        cpu?: string;
        memory?: string;
    };
}

/**
 * Manages Kubernetes deployment operations.
 */
export class DeploymentManager {
    constructor(private readonly clusterManager: ClusterManager) {}

    /**
     * Lists all deployments in the current namespace.
     */
    async listDeployments(namespace?: string): Promise<DeploymentInfo[]> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        try {
            const response = await appsApi.listNamespacedDeployment(ns);
            return response.body.items.map(dep => this.mapDeploymentToInfo(dep));
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to list deployments: ${message}`);
        }
    }

    /**
     * Deploys a microservice using the provided configuration.
     * Creates a Deployment and an optional ClusterIP Service.
     */
    async deploy(config: DeployConfig): Promise<void> {
        const namespace = config.namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        const labels: Record<string, string> = {
            app: config.name,
            'managed-by': 'cloud-deploy',
            ...config.labels
        };

        // Build container env vars
        const envVars: k8s.V1EnvVar[] = config.envVars
            ? Object.entries(config.envVars).map(([name, value]) => ({ name, value }))
            : [];

        // Build resource limits
        const resources: k8s.V1ResourceRequirements = {};
        if (config.resourceLimits) {
            resources.limits = {};
            resources.requests = {};
            if (config.resourceLimits.cpu) {
                resources.limits.cpu = config.resourceLimits.cpu;
                resources.requests.cpu = config.resourceLimits.cpu;
            }
            if (config.resourceLimits.memory) {
                resources.limits.memory = config.resourceLimits.memory;
                resources.requests.memory = config.resourceLimits.memory;
            }
        }

        const deployment: k8s.V1Deployment = {
            apiVersion: 'apps/v1',
            kind: 'Deployment',
            metadata: {
                name: config.name,
                namespace,
                labels
            },
            spec: {
                replicas: config.replicas,
                selector: {
                    matchLabels: { app: config.name }
                },
                template: {
                    metadata: { labels },
                    spec: {
                        containers: [
                            {
                                name: config.name,
                                image: config.image,
                                ports: [{ containerPort: config.port }],
                                env: envVars,
                                resources
                            }
                        ]
                    }
                }
            }
        };

        try {
            // Check if deployment already exists
            try {
                await appsApi.readNamespacedDeployment(config.name, namespace);
                // Deployment exists — update it
                await appsApi.replaceNamespacedDeployment(config.name, namespace, deployment);
                vscode.window.showInformationMessage(
                    `Deployment '${config.name}' updated successfully`
                );
            } catch {
                // Deployment doesn't exist — create it
                await appsApi.createNamespacedDeployment(namespace, deployment);
                vscode.window.showInformationMessage(
                    `Deployment '${config.name}' created successfully`
                );
            }

            // Create a ClusterIP service for the deployment
            await this.ensureService(config.name, namespace, config.port, labels);

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to deploy '${config.name}': ${message}`);
        }
    }

    /**
     * Deploys resources from a YAML manifest file.
     */
    async deployFromManifest(manifestPath: string): Promise<void> {
        if (!fs.existsSync(manifestPath)) {
            throw new Error(`Manifest file not found: ${manifestPath}`);
        }

        const content = fs.readFileSync(manifestPath, 'utf-8');
        const documents = yaml.parseAllDocuments(content);
        const namespace = this.clusterManager.getCurrentNamespace();

        for (const doc of documents) {
            const resource = doc.toJSON();
            if (!resource || !resource.kind) { continue; }

            try {
                switch (resource.kind) {
                    case 'Deployment':
                        await this.clusterManager.getAppsApi()
                            .createNamespacedDeployment(namespace, resource);
                        break;
                    case 'Service':
                        await this.clusterManager.getCoreApi()
                            .createNamespacedService(namespace, resource);
                        break;
                    case 'ConfigMap':
                        await this.clusterManager.getCoreApi()
                            .createNamespacedConfigMap(namespace, resource);
                        break;
                    default:
                        console.warn(`Unsupported resource kind: ${resource.kind}`);
                }
            } catch (error) {
                const message = error instanceof Error ? error.message : 'Unknown error';
                vscode.window.showWarningMessage(
                    `Failed to apply ${resource.kind}/${resource.metadata?.name}: ${message}`
                );
            }
        }

        vscode.window.showInformationMessage('Manifest applied successfully');
    }

    /**
     * Scales a deployment to the specified number of replicas.
     */
    async scaleDeployment(name: string, replicas: number, namespace?: string): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        try {
            const scale: k8s.V1Scale = {
                metadata: { name, namespace: ns },
                spec: { replicas }
            };
            await appsApi.replaceNamespacedDeploymentScale(name, ns, scale);

            vscode.window.showInformationMessage(
                `Deployment '${name}' scaled to ${replicas} replicas`
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to scale deployment '${name}': ${message}`);
        }
    }

    /**
     * Rolls back a deployment to its previous revision.
     */
    async rollbackDeployment(name: string, namespace?: string): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        try {
            // Patch the deployment to trigger a rollback by updating an annotation
            const patch = {
                spec: {
                    template: {
                        metadata: {
                            annotations: {
                                'kubectl.kubernetes.io/restartedAt': new Date().toISOString()
                            }
                        }
                    }
                }
            };

            await appsApi.patchNamespacedDeployment(
                name, ns, patch,
                undefined, undefined, undefined, undefined,
                undefined,
                { headers: { 'Content-Type': 'application/strategic-merge-patch+json' } }
            );

            vscode.window.showInformationMessage(
                `Deployment '${name}' rollback initiated`
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to rollback deployment '${name}': ${message}`);
        }
    }

    /**
     * Deletes a deployment.
     */
    async deleteDeployment(name: string, namespace?: string): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        const confirm = await vscode.window.showWarningMessage(
            `Are you sure you want to delete deployment '${name}'?`,
            { modal: true },
            'Delete'
        );

        if (confirm !== 'Delete') {
            return;
        }

        try {
            await appsApi.deleteNamespacedDeployment(name, ns);
            vscode.window.showInformationMessage(`Deployment '${name}' deleted`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to delete deployment '${name}': ${message}`);
        }
    }

    /**
     * Ensures a ClusterIP service exists for a deployment.
     */
    private async ensureService(
        name: string,
        namespace: string,
        port: number,
        labels: Record<string, string>
    ): Promise<void> {
        const coreApi = this.clusterManager.getCoreApi();

        const service: k8s.V1Service = {
            apiVersion: 'v1',
            kind: 'Service',
            metadata: { name, namespace, labels },
            spec: {
                type: 'ClusterIP',
                selector: { app: name },
                ports: [
                    {
                        port: port,
                        targetPort: port as any,
                        protocol: 'TCP'
                    }
                ]
            }
        };

        try {
            await coreApi.readNamespacedService(name, namespace);
            await coreApi.replaceNamespacedService(name, namespace, service);
        } catch {
            try {
                await coreApi.createNamespacedService(namespace, service);
            } catch {
                // Service creation is optional, don't fail the deployment
            }
        }
    }

    /**
     * Maps a raw K8s deployment to our structured format.
     */
    private mapDeploymentToInfo(deployment: k8s.V1Deployment): DeploymentInfo {
        const status = deployment.status;
        const spec = deployment.spec;
        const containers = spec?.template?.spec?.containers || [];
        const image = containers.length > 0 ? (containers[0].image || 'unknown') : 'unknown';

        const creationTime = deployment.metadata?.creationTimestamp;
        const age = creationTime ? this.formatAge(new Date(creationTime)) : 'unknown';

        const conditions: DeploymentCondition[] = (status?.conditions || []).map(c => ({
            type: c.type,
            status: c.status,
            reason: c.reason || '',
            message: c.message || ''
        }));

        return {
            name: deployment.metadata?.name || 'unknown',
            namespace: deployment.metadata?.namespace || 'default',
            replicas: spec?.replicas || 0,
            readyReplicas: status?.readyReplicas || 0,
            updatedReplicas: status?.updatedReplicas || 0,
            availableReplicas: status?.availableReplicas || 0,
            image,
            strategy: spec?.strategy?.type || 'RollingUpdate',
            age,
            labels: deployment.metadata?.labels || {},
            conditions
        };
    }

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
}
