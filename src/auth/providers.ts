/**
 * Cloud Provider Authentication Module
 * 
 * Defines cloud provider types, credential interfaces, and
 * provider-specific configuration shapes for AWS EKS, GCP GKE, and Azure AKS.
 */

/**
 * Supported cloud provider platforms for Kubernetes cluster management.
 */
export enum CloudProvider {
    AWS = 'aws',
    GCP = 'gcp',
    Azure = 'azure',
    Custom = 'custom'
}

/**
 * Authentication credentials stored securely via VS Code SecretStorage.
 */
export interface AuthCredentials {
    provider: CloudProvider;
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    metadata: Record<string, string>;
}

/**
 * AWS EKS-specific configuration for cluster authentication.
 */
export interface AWSConfig {
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
    clusterName: string;
    roleArn?: string;
}

/**
 * Google Cloud GKE-specific configuration for cluster authentication.
 */
export interface GCPConfig {
    projectId: string;
    zone: string;
    clusterName: string;
    serviceAccountKey?: string;
}

/**
 * Azure AKS-specific configuration for cluster authentication.
 */
export interface AzureConfig {
    subscriptionId: string;
    resourceGroup: string;
    clusterName: string;
    tenantId: string;
    clientId?: string;
    clientSecret?: string;
}

/**
 * Custom kubeconfig-based configuration.
 */
export interface CustomConfig {
    kubeconfigPath: string;
    context?: string;
}

/**
 * Union type for all provider configurations.
 */
export type ProviderConfig = AWSConfig | GCPConfig | AzureConfig | CustomConfig;

/**
 * Provider display metadata for UI rendering.
 */
export const PROVIDER_INFO: Record<CloudProvider, { label: string; description: string; icon: string }> = {
    [CloudProvider.AWS]: {
        label: 'Amazon Web Services (EKS)',
        description: 'Connect to AWS Elastic Kubernetes Service',
        icon: '$(cloud)'
    },
    [CloudProvider.GCP]: {
        label: 'Google Cloud Platform (GKE)',
        description: 'Connect to Google Kubernetes Engine',
        icon: '$(cloud)'
    },
    [CloudProvider.Azure]: {
        label: 'Microsoft Azure (AKS)',
        description: 'Connect to Azure Kubernetes Service',
        icon: '$(cloud)'
    },
    [CloudProvider.Custom]: {
        label: 'Custom Kubeconfig',
        description: 'Use an existing kubeconfig file',
        icon: '$(file)'
    }
};
