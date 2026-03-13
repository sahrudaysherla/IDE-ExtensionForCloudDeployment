/**
 * Authentication Manager
 * 
 * Handles secure credential storage and retrieval using VS Code's SecretStorage API.
 * Supports multi-provider authentication (AWS, GCP, Azure, Custom) with encrypted
 * credential persistence.
 */

import * as vscode from 'vscode';
import { CloudProvider, AuthCredentials, PROVIDER_INFO } from './providers';

const SECRET_KEY_PREFIX = 'cloudDeploy.auth';

/**
 * Manages authentication state and secure credential storage for cloud providers.
 * Uses VS Code's built-in SecretStorage API to encrypt credentials at rest.
 */
export class AuthManager {
    private readonly secretStorage: vscode.SecretStorage;
    private readonly _onDidChangeAuth = new vscode.EventEmitter<CloudProvider>();

    /** Fires when authentication state changes for any provider. */
    public readonly onDidChangeAuth = this._onDidChangeAuth.event;

    constructor(private readonly context: vscode.ExtensionContext) {
        this.secretStorage = context.secrets;
    }

    /**
     * Initiates the authentication flow for a selected cloud provider.
     * Shows a QuickPick for provider selection and then prompts for credentials.
     */
    async authenticate(provider?: CloudProvider): Promise<boolean> {
        if (!provider) {
            const selected = await vscode.window.showQuickPick(
                Object.values(CloudProvider).map(p => ({
                    label: `${PROVIDER_INFO[p].icon} ${PROVIDER_INFO[p].label}`,
                    description: PROVIDER_INFO[p].description,
                    provider: p
                })),
                {
                    placeHolder: 'Select a cloud provider to authenticate with',
                    title: 'Cloud Deploy: Authentication'
                }
            );

            if (!selected) {
                return false;
            }
            provider = selected.provider;
        }

        try {
            const credentials = await this.promptForCredentials(provider);
            if (!credentials) {
                return false;
            }

            await this.storeCredentials(provider, credentials);
            this._onDidChangeAuth.fire(provider);

            vscode.window.showInformationMessage(
                `Successfully authenticated with ${PROVIDER_INFO[provider].label}`
            );
            return true;
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            vscode.window.showErrorMessage(
                `Authentication failed for ${PROVIDER_INFO[provider].label}: ${message}`
            );
            return false;
        }
    }

    /**
     * Prompts the user for provider-specific credentials via input boxes.
     */
    private async promptForCredentials(provider: CloudProvider): Promise<AuthCredentials | undefined> {
        const metadata: Record<string, string> = {};

        switch (provider) {
            case CloudProvider.AWS: {
                const accessKeyId = await vscode.window.showInputBox({
                    prompt: 'Enter AWS Access Key ID',
                    placeHolder: 'AKIAIOSFODNN7EXAMPLE',
                    ignoreFocusOut: true
                });
                if (!accessKeyId) { return undefined; }

                const secretAccessKey = await vscode.window.showInputBox({
                    prompt: 'Enter AWS Secret Access Key',
                    password: true,
                    ignoreFocusOut: true
                });
                if (!secretAccessKey) { return undefined; }

                const region = await vscode.window.showInputBox({
                    prompt: 'Enter AWS Region',
                    placeHolder: 'us-east-1',
                    value: 'us-east-1',
                    ignoreFocusOut: true
                });
                if (!region) { return undefined; }

                const clusterName = await vscode.window.showInputBox({
                    prompt: 'Enter EKS Cluster Name',
                    ignoreFocusOut: true
                });
                if (!clusterName) { return undefined; }

                metadata.accessKeyId = accessKeyId;
                metadata.region = region;
                metadata.clusterName = clusterName;

                return {
                    provider,
                    accessToken: secretAccessKey,
                    metadata
                };
            }

            case CloudProvider.GCP: {
                const projectId = await vscode.window.showInputBox({
                    prompt: 'Enter GCP Project ID',
                    ignoreFocusOut: true
                });
                if (!projectId) { return undefined; }

                const zone = await vscode.window.showInputBox({
                    prompt: 'Enter GCP Zone',
                    placeHolder: 'us-central1-a',
                    value: 'us-central1-a',
                    ignoreFocusOut: true
                });
                if (!zone) { return undefined; }

                const clusterName = await vscode.window.showInputBox({
                    prompt: 'Enter GKE Cluster Name',
                    ignoreFocusOut: true
                });
                if (!clusterName) { return undefined; }

                const serviceAccountKey = await vscode.window.showInputBox({
                    prompt: 'Enter path to Service Account Key JSON (optional)',
                    ignoreFocusOut: true
                });

                metadata.projectId = projectId;
                metadata.zone = zone;
                metadata.clusterName = clusterName;
                if (serviceAccountKey) {
                    metadata.serviceAccountKeyPath = serviceAccountKey;
                }

                return {
                    provider,
                    metadata
                };
            }

            case CloudProvider.Azure: {
                const subscriptionId = await vscode.window.showInputBox({
                    prompt: 'Enter Azure Subscription ID',
                    ignoreFocusOut: true
                });
                if (!subscriptionId) { return undefined; }

                const resourceGroup = await vscode.window.showInputBox({
                    prompt: 'Enter Azure Resource Group',
                    ignoreFocusOut: true
                });
                if (!resourceGroup) { return undefined; }

                const clusterName = await vscode.window.showInputBox({
                    prompt: 'Enter AKS Cluster Name',
                    ignoreFocusOut: true
                });
                if (!clusterName) { return undefined; }

                const tenantId = await vscode.window.showInputBox({
                    prompt: 'Enter Azure Tenant ID',
                    ignoreFocusOut: true
                });
                if (!tenantId) { return undefined; }

                metadata.subscriptionId = subscriptionId;
                metadata.resourceGroup = resourceGroup;
                metadata.clusterName = clusterName;
                metadata.tenantId = tenantId;

                return {
                    provider,
                    metadata
                };
            }

            case CloudProvider.Custom: {
                const kubeconfigPath = await vscode.window.showInputBox({
                    prompt: 'Enter path to kubeconfig file',
                    placeHolder: '~/.kube/config',
                    ignoreFocusOut: true
                });
                if (!kubeconfigPath) { return undefined; }

                metadata.kubeconfigPath = kubeconfigPath;

                return {
                    provider,
                    metadata
                };
            }
        }
    }

    /**
     * Stores credentials securely using VS Code's SecretStorage API.
     * Credentials are encrypted at rest by the OS keychain.
     */
    async storeCredentials(provider: CloudProvider, credentials: AuthCredentials): Promise<void> {
        const key = `${SECRET_KEY_PREFIX}.${provider}`;
        await this.secretStorage.store(key, JSON.stringify(credentials));
    }

    /**
     * Retrieves stored credentials for a specific provider.
     */
    async getCredentials(provider: CloudProvider): Promise<AuthCredentials | undefined> {
        const key = `${SECRET_KEY_PREFIX}.${provider}`;
        const stored = await this.secretStorage.get(key);

        if (!stored) {
            return undefined;
        }

        try {
            return JSON.parse(stored) as AuthCredentials;
        } catch {
            return undefined;
        }
    }

    /**
     * Checks if credentials exist for a specific provider.
     */
    async isAuthenticated(provider: CloudProvider): Promise<boolean> {
        const credentials = await this.getCredentials(provider);
        if (!credentials) {
            return false;
        }

        // Check token expiration if applicable
        if (credentials.expiresAt && Date.now() > credentials.expiresAt) {
            return false;
        }

        return true;
    }

    /**
     * Returns the currently authenticated provider, if any.
     */
    async getAuthenticatedProvider(): Promise<CloudProvider | undefined> {
        for (const provider of Object.values(CloudProvider)) {
            if (await this.isAuthenticated(provider)) {
                return provider;
            }
        }
        return undefined;
    }

    /**
     * Removes stored credentials for a provider (logout).
     */
    async logout(provider: CloudProvider): Promise<void> {
        const key = `${SECRET_KEY_PREFIX}.${provider}`;
        await this.secretStorage.delete(key);
        this._onDidChangeAuth.fire(provider);

        vscode.window.showInformationMessage(
            `Logged out from ${PROVIDER_INFO[provider].label}`
        );
    }

    /**
     * Removes all stored credentials (full logout).
     */
    async logoutAll(): Promise<void> {
        for (const provider of Object.values(CloudProvider)) {
            const key = `${SECRET_KEY_PREFIX}.${provider}`;
            await this.secretStorage.delete(key);
        }
        this._onDidChangeAuth.fire(CloudProvider.Custom);
    }

    dispose(): void {
        this._onDidChangeAuth.dispose();
    }
}
