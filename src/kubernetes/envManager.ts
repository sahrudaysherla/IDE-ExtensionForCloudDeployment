/**
 * Environment Variable Manager
 * 
 * Manages environment variables on Kubernetes deployments, ConfigMaps,
 * and Secrets with full CRUD operations.
 */

import * as k8s from '@kubernetes/client-node';
import * as vscode from 'vscode';
import { ClusterManager } from './clusterManager';

/**
 * Structured environment variable for display.
 */
export interface EnvVarInfo {
    name: string;
    value: string;
    source: 'direct' | 'configMap' | 'secret';
    sourceRef?: string;
}

/**
 * ConfigMap or Secret summary.
 */
export interface ConfigResource {
    name: string;
    namespace: string;
    type: 'configMap' | 'secret';
    dataKeys: string[];
    age: string;
}

/**
 * Manages environment variables for deployments, including ConfigMaps and Secrets.
 */
export class EnvManager {
    constructor(private readonly clusterManager: ClusterManager) {}

    /**
     * Gets all environment variables for a deployment's primary container.
     */
    async getEnvVars(deploymentName: string, namespace?: string): Promise<EnvVarInfo[]> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        try {
            const response = await appsApi.readNamespacedDeployment(deploymentName, ns);
            const containers = response.body.spec?.template?.spec?.containers || [];

            if (containers.length === 0) {
                return [];
            }

            const envVars: EnvVarInfo[] = [];
            const container = containers[0]; // Primary container

            // Direct env vars
            for (const env of container.env || []) {
                if (env.valueFrom?.configMapKeyRef) {
                    envVars.push({
                        name: env.name,
                        value: `<from configMap: ${env.valueFrom.configMapKeyRef.name}>`,
                        source: 'configMap',
                        sourceRef: env.valueFrom.configMapKeyRef.name
                    });
                } else if (env.valueFrom?.secretKeyRef) {
                    envVars.push({
                        name: env.name,
                        value: '<secret>',
                        source: 'secret',
                        sourceRef: env.valueFrom.secretKeyRef.name
                    });
                } else {
                    envVars.push({
                        name: env.name,
                        value: env.value || '',
                        source: 'direct'
                    });
                }
            }

            return envVars;
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to get env vars for '${deploymentName}': ${message}`);
        }
    }

    /**
     * Sets or updates an environment variable on a deployment.
     */
    async setEnvVar(
        deploymentName: string,
        key: string,
        value: string,
        namespace?: string
    ): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        try {
            const response = await appsApi.readNamespacedDeployment(deploymentName, ns);
            const deployment = response.body;
            const containers = deployment.spec?.template?.spec?.containers;

            if (!containers || containers.length === 0) {
                throw new Error('No containers found in deployment');
            }

            const container = containers[0];
            if (!container.env) {
                container.env = [];
            }

            // Check if env var already exists
            const existingIndex = container.env.findIndex(e => e.name === key);
            if (existingIndex >= 0) {
                container.env[existingIndex].value = value;
                container.env[existingIndex].valueFrom = undefined;
            } else {
                container.env.push({ name: key, value });
            }

            await appsApi.replaceNamespacedDeployment(deploymentName, ns, deployment);

            vscode.window.showInformationMessage(
                `Environment variable '${key}' set on '${deploymentName}'`
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to set env var '${key}': ${message}`);
        }
    }

    /**
     * Deletes an environment variable from a deployment.
     */
    async deleteEnvVar(
        deploymentName: string,
        key: string,
        namespace?: string
    ): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const appsApi = this.clusterManager.getAppsApi();

        try {
            const response = await appsApi.readNamespacedDeployment(deploymentName, ns);
            const deployment = response.body;
            const containers = deployment.spec?.template?.spec?.containers;

            if (!containers || containers.length === 0) {
                throw new Error('No containers found in deployment');
            }

            const container = containers[0];
            if (container.env) {
                container.env = container.env.filter(e => e.name !== key);
            }

            await appsApi.replaceNamespacedDeployment(deploymentName, ns, deployment);

            vscode.window.showInformationMessage(
                `Environment variable '${key}' removed from '${deploymentName}'`
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to delete env var '${key}': ${message}`);
        }
    }

    /**
     * Lists all ConfigMaps in the current namespace.
     */
    async listConfigMaps(namespace?: string): Promise<ConfigResource[]> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();

        try {
            const response = await coreApi.listNamespacedConfigMap(ns);
            return response.body.items.map(cm => ({
                name: cm.metadata?.name || 'unknown',
                namespace: cm.metadata?.namespace || ns,
                type: 'configMap' as const,
                dataKeys: Object.keys(cm.data || {}),
                age: this.formatAge(cm.metadata?.creationTimestamp
                    ? new Date(cm.metadata.creationTimestamp) : new Date())
            }));
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to list ConfigMaps: ${message}`);
        }
    }

    /**
     * Lists all Secrets in the current namespace.
     */
    async listSecrets(namespace?: string): Promise<ConfigResource[]> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();

        try {
            const response = await coreApi.listNamespacedSecret(ns);
            return response.body.items.map(secret => ({
                name: secret.metadata?.name || 'unknown',
                namespace: secret.metadata?.namespace || ns,
                type: 'secret' as const,
                dataKeys: Object.keys(secret.data || {}),
                age: this.formatAge(secret.metadata?.creationTimestamp
                    ? new Date(secret.metadata.creationTimestamp) : new Date())
            }));
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to list Secrets: ${message}`);
        }
    }

    /**
     * Creates a new ConfigMap with the given data.
     */
    async createConfigMap(
        name: string,
        data: Record<string, string>,
        namespace?: string
    ): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();

        const configMap: k8s.V1ConfigMap = {
            apiVersion: 'v1',
            kind: 'ConfigMap',
            metadata: {
                name,
                namespace: ns,
                labels: { 'managed-by': 'cloud-deploy' }
            },
            data
        };

        try {
            await coreApi.createNamespacedConfigMap(ns, configMap);
            vscode.window.showInformationMessage(`ConfigMap '${name}' created`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to create ConfigMap '${name}': ${message}`);
        }
    }

    /**
     * Updates an existing ConfigMap.
     */
    async updateConfigMap(
        name: string,
        data: Record<string, string>,
        namespace?: string
    ): Promise<void> {
        const ns = namespace || this.clusterManager.getCurrentNamespace();
        const coreApi = this.clusterManager.getCoreApi();

        try {
            const response = await coreApi.readNamespacedConfigMap(name, ns);
            const configMap = response.body;
            configMap.data = { ...configMap.data, ...data };

            await coreApi.replaceNamespacedConfigMap(name, ns, configMap);
            vscode.window.showInformationMessage(`ConfigMap '${name}' updated`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            throw new Error(`Failed to update ConfigMap '${name}': ${message}`);
        }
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
