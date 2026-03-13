/**
 * Sidebar Webview Provider
 * 
 * Implements vscode.WebviewViewProvider to render the Cloud Deploy
 * sidebar panel with full HTML/CSS/JS interface.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { MessageHandler, WebviewMessage } from './messageHandler';

/**
 * Provides the sidebar webview panel for the Cloud Deploy extension.
 * Manages webview lifecycle, content security policy, and message passing.
 */
export class SidebarProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'cloudDeploy.sidebar';

    private view?: vscode.WebviewView;

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly messageHandler: MessageHandler
    ) {}

    /**
     * Called when the webview view is first resolved (made visible).
     */
    resolveWebviewView(
        webviewView: vscode.WebviewView,
        context: vscode.WebviewViewResolveContext,
        token: vscode.CancellationToken
    ): void | Thenable<void> {
        this.view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, 'media'),
                vscode.Uri.joinPath(this.extensionUri, 'out')
            ]
        };

        webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

        // Handle messages from the webview
        webviewView.webview.onDidReceiveMessage(async (message: WebviewMessage) => {
            const response = await this.messageHandler.handleMessage(
                message,
                webviewView.webview
            );

            if (response) {
                webviewView.webview.postMessage(response);
            }
        });

        // Handle view becoming visible again
        webviewView.onDidChangeVisibility(() => {
            if (webviewView.visible) {
                // Refresh data when panel becomes visible
                webviewView.webview.postMessage({ type: 'refresh' });
            }
        });
    }

    /**
     * Posts a message to the webview (called from extension host).
     */
    public postMessage(message: any): void {
        if (this.view) {
            this.view.webview.postMessage(message);
        }
    }

    /**
     * Generates the full HTML content for the sidebar webview
     * with embedded CSS and JavaScript.
     */
    private getHtmlForWebview(webview: vscode.Webview): string {
        // Get URIs for external CSS/JS files
        const mediaPath = vscode.Uri.joinPath(this.extensionUri, 'media');
        const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaPath, 'sidebar.css'));
        const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaPath, 'sidebar.js'));

        // Content Security Policy
        const nonce = this.getNonce();

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="
        default-src 'none';
        style-src ${webview.cspSource} 'unsafe-inline';
        script-src 'nonce-${nonce}';
        font-src ${webview.cspSource};
        img-src ${webview.cspSource} https:;
    ">
    <link href="${cssUri}" rel="stylesheet">
    <title>Cloud Deploy</title>
</head>
<body>
    <!-- Connection Banner -->
    <div id="connection-banner" class="banner banner-disconnected">
        <div class="banner-content">
            <span class="banner-icon">⚡</span>
            <span class="banner-text">Not connected to a cluster</span>
        </div>
        <button id="btn-connect" class="btn btn-sm btn-primary">Connect</button>
    </div>

    <!-- Cluster Info Bar -->
    <div id="cluster-info" class="cluster-info hidden">
        <div class="cluster-details">
            <div class="cluster-field">
                <span class="field-label">Cluster</span>
                <span class="field-value" id="cluster-name">—</span>
            </div>
            <div class="cluster-field">
                <span class="field-label">Namespace</span>
                <select id="namespace-select" class="select-sm">
                    <option value="default">default</option>
                </select>
            </div>
        </div>
        <div class="cluster-actions">
            <button id="btn-switch-ctx" class="btn-icon" title="Switch Context">⟲</button>
            <button id="btn-disconnect" class="btn-icon" title="Disconnect">✕</button>
        </div>
    </div>

    <!-- Tab Navigation -->
    <nav class="tab-nav">
        <button class="tab-btn active" data-tab="pods">
            <span class="tab-icon">◉</span> Pods
        </button>
        <button class="tab-btn" data-tab="deploy">
            <span class="tab-icon">▲</span> Deploy
        </button>
        <button class="tab-btn" data-tab="logs">
            <span class="tab-icon">📋</span> Logs
        </button>
        <button class="tab-btn" data-tab="terminal">
            <span class="tab-icon">⌨</span> Terminal
        </button>
        <button class="tab-btn" data-tab="envvars">
            <span class="tab-icon">⚙</span> Env Vars
        </button>
    </nav>

    <!-- ═══════ Pods Tab ═══════ -->
    <div id="tab-pods" class="tab-content active">
        <div class="tab-header">
            <h3>Pods</h3>
            <button id="btn-refresh-pods" class="btn-icon" title="Refresh">↻</button>
        </div>
        <div id="pod-list" class="item-list">
            <div class="empty-state">
                <span class="empty-icon">☸</span>
                <p>Connect to a cluster to view pods</p>
            </div>
        </div>
    </div>

    <!-- ═══════ Deploy Tab ═══════ -->
    <div id="tab-deploy" class="tab-content">
        <div class="tab-header">
            <h3>Deploy Microservice</h3>
        </div>
        <form id="deploy-form" class="form">
            <div class="form-group">
                <label for="deploy-name">Service Name</label>
                <input type="text" id="deploy-name" placeholder="my-service" required>
            </div>
            <div class="form-group">
                <label for="deploy-image">Container Image</label>
                <input type="text" id="deploy-image" placeholder="nginx:latest" required>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label for="deploy-replicas">Replicas</label>
                    <input type="number" id="deploy-replicas" value="1" min="1" max="50">
                </div>
                <div class="form-group">
                    <label for="deploy-port">Port</label>
                    <input type="number" id="deploy-port" value="80" min="1" max="65535">
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label for="deploy-cpu">CPU Limit</label>
                    <input type="text" id="deploy-cpu" placeholder="500m">
                </div>
                <div class="form-group">
                    <label for="deploy-memory">Memory Limit</label>
                    <input type="text" id="deploy-memory" placeholder="256Mi">
                </div>
            </div>
            <div class="form-actions">
                <button type="submit" class="btn btn-primary btn-full">
                    <span class="btn-icon-left">▲</span> Deploy
                </button>
                <button type="button" id="btn-deploy-manifest" class="btn btn-secondary btn-full">
                    <span class="btn-icon-left">📄</span> Deploy from YAML
                </button>
            </div>
        </form>

        <div class="section-divider"></div>
        <div class="tab-header">
            <h3>Active Deployments</h3>
            <button id="btn-refresh-deployments" class="btn-icon" title="Refresh">↻</button>
        </div>
        <div id="deployment-list" class="item-list">
            <div class="empty-state">
                <span class="empty-icon">📦</span>
                <p>No deployments found</p>
            </div>
        </div>
    </div>

    <!-- ═══════ Logs Tab ═══════ -->
    <div id="tab-logs" class="tab-content">
        <div class="tab-header">
            <h3>Pod Logs</h3>
            <div class="header-actions">
                <select id="log-pod-select" class="select-sm">
                    <option value="">Select a pod...</option>
                </select>
                <button id="btn-follow-logs" class="btn-icon toggle-btn" title="Follow Logs">⤓</button>
                <button id="btn-clear-logs" class="btn-icon" title="Clear Logs">🗑</button>
            </div>
        </div>
        <div class="log-toolbar">
            <input type="text" id="log-search" class="input-sm" placeholder="Filter logs...">
            <label class="checkbox-label">
                <input type="checkbox" id="log-timestamps" checked> Timestamps
            </label>
        </div>
        <div id="log-viewer" class="log-viewer">
            <div class="empty-state">
                <span class="empty-icon">📋</span>
                <p>Select a pod to view logs</p>
            </div>
        </div>
    </div>

    <!-- ═══════ Terminal Tab ═══════ -->
    <div id="tab-terminal" class="tab-content">
        <div class="tab-header">
            <h3>Container Shell</h3>
        </div>
        <div class="terminal-controls">
            <select id="terminal-pod-select" class="select-sm">
                <option value="">Select a pod...</option>
            </select>
            <select id="terminal-container-select" class="select-sm">
                <option value="">Container...</option>
            </select>
            <button id="btn-open-terminal" class="btn btn-sm btn-primary">
                Open Shell
            </button>
        </div>
        <div class="terminal-info">
            <div class="info-card">
                <span class="info-icon">💡</span>
                <div>
                    <p><strong>Shell sessions open in VS Code's integrated terminal.</strong></p>
                    <p>Select a pod and container above, then click "Open Shell" to start an interactive session.</p>
                    <p class="text-muted">Default shell can be configured in settings.</p>
                </div>
            </div>
        </div>
    </div>

    <!-- ═══════ Env Vars Tab ═══════ -->
    <div id="tab-envvars" class="tab-content">
        <div class="tab-header">
            <h3>Environment Variables</h3>
        </div>
        <div class="env-controls">
            <select id="env-deployment-select" class="select-sm">
                <option value="">Select a deployment...</option>
            </select>
            <button id="btn-refresh-env" class="btn-icon" title="Refresh">↻</button>
        </div>
        <div id="env-list" class="item-list">
            <div class="empty-state">
                <span class="empty-icon">⚙</span>
                <p>Select a deployment to manage env vars</p>
            </div>
        </div>
        <div class="section-divider"></div>
        <div class="env-add-form">
            <h4>Add / Update Variable</h4>
            <div class="form-row">
                <input type="text" id="env-key" class="input-sm" placeholder="KEY">
                <input type="text" id="env-value" class="input-sm" placeholder="value">
            </div>
            <button id="btn-add-env" class="btn btn-sm btn-primary btn-full">Set Variable</button>
        </div>
    </div>

    <!-- ═══════ Auth Modal ═══════ -->
    <div id="auth-modal" class="modal hidden">
        <div class="modal-backdrop"></div>
        <div class="modal-content">
            <div class="modal-header">
                <h3>Authentication</h3>
                <button class="modal-close" id="btn-close-modal">✕</button>
            </div>
            <div class="modal-body">
                <button class="auth-provider-btn" data-provider="aws">
                    <span class="provider-icon">☁</span>
                    <div>
                        <strong>Amazon Web Services (EKS)</strong>
                        <small>Connect to AWS Elastic Kubernetes Service</small>
                    </div>
                </button>
                <button class="auth-provider-btn" data-provider="gcp">
                    <span class="provider-icon">☁</span>
                    <div>
                        <strong>Google Cloud Platform (GKE)</strong>
                        <small>Connect to Google Kubernetes Engine</small>
                    </div>
                </button>
                <button class="auth-provider-btn" data-provider="azure">
                    <span class="provider-icon">☁</span>
                    <div>
                        <strong>Microsoft Azure (AKS)</strong>
                        <small>Connect to Azure Kubernetes Service</small>
                    </div>
                </button>
                <button class="auth-provider-btn" data-provider="custom">
                    <span class="provider-icon">📁</span>
                    <div>
                        <strong>Custom Kubeconfig</strong>
                        <small>Use an existing kubeconfig file</small>
                    </div>
                </button>
            </div>
        </div>
    </div>

    <!-- Loading Overlay -->
    <div id="loading-overlay" class="loading-overlay hidden">
        <div class="spinner"></div>
        <span id="loading-text">Loading...</span>
    </div>

    <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
    }

    /**
     * Generates a random nonce for Content Security Policy.
     */
    private getNonce(): string {
        let text = '';
        const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        for (let i = 0; i < 32; i++) {
            text += possible.charAt(Math.floor(Math.random() * possible.length));
        }
        return text;
    }
}
