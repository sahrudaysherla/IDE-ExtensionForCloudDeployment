/**
 * Cloud Deploy - Sidebar JavaScript
 * 
 * Client-side logic for the sidebar webview. Handles tab switching,
 * form interactions, pod list rendering, log streaming display,
 * terminal controls, env var CRUD, and vscode.postMessage communication.
 */

(function () {
    // Acquire the VS Code API for messaging
    const vscode = acquireVsCodeApi();

    // ─── State ──────────────────────────────────────────────────
    let isConnected = false;
    let currentPods = [];
    let currentDeployments = [];
    let isFollowingLogs = false;
    let currentLogPod = null;

    // ─── DOM Elements ───────────────────────────────────────────
    const connectionBanner = document.getElementById('connection-banner');
    const bannerText = connectionBanner.querySelector('.banner-text');
    const btnConnect = document.getElementById('btn-connect');
    const clusterInfoEl = document.getElementById('cluster-info');
    const clusterNameEl = document.getElementById('cluster-name');
    const namespaceSelect = document.getElementById('namespace-select');
    const btnSwitchCtx = document.getElementById('btn-switch-ctx');
    const btnDisconnect = document.getElementById('btn-disconnect');
    const loadingOverlay = document.getElementById('loading-overlay');
    const loadingText = document.getElementById('loading-text');

    // Tabs
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');

    // Pods
    const podList = document.getElementById('pod-list');
    const btnRefreshPods = document.getElementById('btn-refresh-pods');

    // Deploy
    const deployForm = document.getElementById('deploy-form');
    const btnDeployManifest = document.getElementById('btn-deploy-manifest');
    const deploymentList = document.getElementById('deployment-list');
    const btnRefreshDeployments = document.getElementById('btn-refresh-deployments');

    // Logs
    const logPodSelect = document.getElementById('log-pod-select');
    const btnFollowLogs = document.getElementById('btn-follow-logs');
    const btnClearLogs = document.getElementById('btn-clear-logs');
    const logSearch = document.getElementById('log-search');
    const logTimestamps = document.getElementById('log-timestamps');
    const logViewer = document.getElementById('log-viewer');

    // Terminal
    const terminalPodSelect = document.getElementById('terminal-pod-select');
    const terminalContainerSelect = document.getElementById('terminal-container-select');
    const btnOpenTerminal = document.getElementById('btn-open-terminal');

    // Env Vars
    const envDeploymentSelect = document.getElementById('env-deployment-select');
    const btnRefreshEnv = document.getElementById('btn-refresh-env');
    const envList = document.getElementById('env-list');
    const envKey = document.getElementById('env-key');
    const envValue = document.getElementById('env-value');
    const btnAddEnv = document.getElementById('btn-add-env');

    // Modal
    const authModal = document.getElementById('auth-modal');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const authProviderBtns = document.querySelectorAll('.auth-provider-btn');

    // ─── Tab Switching ──────────────────────────────────────────
    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.dataset.tab;

            tabButtons.forEach(b => b.classList.remove('active'));
            tabContents.forEach(c => c.classList.remove('active'));

            btn.classList.add('active');
            document.getElementById(`tab-${targetTab}`).classList.add('active');

            // Refresh data when switching tabs
            if (isConnected) {
                switch (targetTab) {
                    case 'pods':
                        vscode.postMessage({ type: 'listPods' });
                        break;
                    case 'deploy':
                        vscode.postMessage({ type: 'listDeployments' });
                        break;
                    case 'logs':
                        updateLogPodSelect();
                        break;
                    case 'terminal':
                        updateTerminalPodSelect();
                        break;
                    case 'envvars':
                        updateEnvDeploymentSelect();
                        break;
                }
            }
        });
    });

    // ─── Connection ─────────────────────────────────────────────
    btnConnect.addEventListener('click', () => {
        showLoading('Connecting to cluster...');
        vscode.postMessage({ type: 'connect' });
    });

    btnDisconnect.addEventListener('click', () => {
        vscode.postMessage({ type: 'disconnect' });
    });

    btnSwitchCtx.addEventListener('click', () => {
        vscode.postMessage({ type: 'getContexts' });
    });

    namespaceSelect.addEventListener('change', () => {
        const ns = namespaceSelect.value;
        vscode.postMessage({ type: 'setNamespace', payload: { namespace: ns } });
    });

    // ─── Pods ───────────────────────────────────────────────────
    btnRefreshPods.addEventListener('click', () => {
        vscode.postMessage({ type: 'listPods' });
    });

    // ─── Deploy ────────────────────────────────────────────────
    deployForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const config = {
            name: document.getElementById('deploy-name').value,
            image: document.getElementById('deploy-image').value,
            replicas: parseInt(document.getElementById('deploy-replicas').value) || 1,
            port: parseInt(document.getElementById('deploy-port').value) || 80,
            resourceLimits: {}
        };

        const cpu = document.getElementById('deploy-cpu').value;
        const memory = document.getElementById('deploy-memory').value;
        if (cpu) { config.resourceLimits.cpu = cpu; }
        if (memory) { config.resourceLimits.memory = memory; }

        showLoading('Deploying microservice...');
        vscode.postMessage({ type: 'deploy', payload: config });
    });

    btnDeployManifest.addEventListener('click', () => {
        vscode.postMessage({ type: 'deployManifest' });
    });

    btnRefreshDeployments.addEventListener('click', () => {
        vscode.postMessage({ type: 'listDeployments' });
    });

    // ─── Logs ──────────────────────────────────────────────────
    logPodSelect.addEventListener('change', () => {
        const podName = logPodSelect.value;
        if (!podName) { return; }

        currentLogPod = podName;
        logViewer.innerHTML = '<div class="log-line" style="color: var(--vscode-descriptionForeground);">Loading logs...</div>';

        vscode.postMessage({
            type: 'getPodLogs',
            payload: {
                podName,
                follow: isFollowingLogs,
                timestamps: logTimestamps.checked,
                tailLines: 500
            }
        });
    });

    btnFollowLogs.addEventListener('click', () => {
        isFollowingLogs = !isFollowingLogs;
        btnFollowLogs.classList.toggle('active', isFollowingLogs);

        if (currentLogPod) {
            if (isFollowingLogs) {
                vscode.postMessage({
                    type: 'getPodLogs',
                    payload: {
                        podName: currentLogPod,
                        follow: true,
                        timestamps: logTimestamps.checked
                    }
                });
            } else {
                vscode.postMessage({
                    type: 'stopLogStream',
                    payload: { podName: currentLogPod }
                });
            }
        }
    });

    btnClearLogs.addEventListener('click', () => {
        logViewer.innerHTML = '';
    });

    logSearch.addEventListener('input', () => {
        const filter = logSearch.value.toLowerCase();
        const logLines = logViewer.querySelectorAll('.log-line');
        logLines.forEach(line => {
            const text = line.textContent.toLowerCase();
            if (!filter || text.includes(filter)) {
                line.style.display = '';
                // Highlight matched text
                if (filter) {
                    line.classList.add('log-highlight');
                } else {
                    line.classList.remove('log-highlight');
                }
            } else {
                line.style.display = 'none';
                line.classList.remove('log-highlight');
            }
        });
    });

    // ─── Terminal ──────────────────────────────────────────────
    terminalPodSelect.addEventListener('change', () => {
        const podName = terminalPodSelect.value;
        if (!podName) {
            terminalContainerSelect.innerHTML = '<option value="">Container...</option>';
            return;
        }

        const pod = currentPods.find(p => p.name === podName);
        if (pod) {
            terminalContainerSelect.innerHTML = pod.containers
                .map(c => `<option value="${c.name}">${c.name} (${c.image})</option>`)
                .join('');
        }
    });

    btnOpenTerminal.addEventListener('click', () => {
        const podName = terminalPodSelect.value;
        const containerName = terminalContainerSelect.value;

        if (!podName) {
            return;
        }

        vscode.postMessage({
            type: 'execShell',
            payload: { podName, container: containerName || undefined }
        });
    });

    // ─── Env Vars ──────────────────────────────────────────────
    envDeploymentSelect.addEventListener('change', () => {
        const deployment = envDeploymentSelect.value;
        if (!deployment) {
            envList.innerHTML = '<div class="empty-state"><span class="empty-icon">⚙</span><p>Select a deployment to manage env vars</p></div>';
            return;
        }

        vscode.postMessage({
            type: 'getEnvVars',
            payload: { deployment }
        });
    });

    btnRefreshEnv.addEventListener('click', () => {
        const deployment = envDeploymentSelect.value;
        if (deployment) {
            vscode.postMessage({ type: 'getEnvVars', payload: { deployment } });
        }
    });

    btnAddEnv.addEventListener('click', () => {
        const deployment = envDeploymentSelect.value;
        const key = envKey.value.trim();
        const value = envValue.value;

        if (!deployment || !key) { return; }

        vscode.postMessage({
            type: 'setEnvVar',
            payload: { deployment, key, value }
        });

        envKey.value = '';
        envValue.value = '';
    });

    // ─── Modal ─────────────────────────────────────────────────
    btnCloseModal.addEventListener('click', () => {
        authModal.classList.add('hidden');
    });

    authProviderBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const provider = btn.dataset.provider;
            authModal.classList.add('hidden');
            vscode.postMessage({ type: 'authenticate', payload: { provider } });
        });
    });

    // ─── Message Handler ───────────────────────────────────────
    window.addEventListener('message', event => {
        const message = event.data;

        switch (message.type) {
            case 'clusterInfo':
                handleClusterInfo(message.payload);
                break;
            case 'disconnected':
                handleDisconnected();
                break;
            case 'namespaces':
                updateNamespaceSelect(message.payload);
                break;
            case 'namespaceChanged':
                vscode.postMessage({ type: 'listPods' });
                vscode.postMessage({ type: 'listDeployments' });
                break;
            case 'pods':
                renderPods(message.payload);
                break;
            case 'deployments':
                renderDeployments(message.payload);
                hideLoading();
                break;
            case 'podLogs':
                renderLogs(message.payload.logs);
                break;
            case 'logChunk':
                appendLogChunk(message.payload.chunk);
                break;
            case 'logStreamStarted':
                // Stream started
                break;
            case 'envVars':
                renderEnvVars(message.payload);
                break;
            case 'error':
                hideLoading();
                console.error('Error:', message.error);
                break;
            case 'refresh':
                if (isConnected) {
                    vscode.postMessage({ type: 'listPods' });
                    vscode.postMessage({ type: 'listDeployments' });
                }
                break;
        }
    });

    // ─── Render Functions ──────────────────────────────────────

    function handleClusterInfo(info) {
        hideLoading();
        if (!info) {
            handleDisconnected();
            return;
        }

        isConnected = true;

        connectionBanner.className = 'banner banner-connected';
        bannerText.textContent = `Connected to ${info.context}`;
        btnConnect.classList.add('hidden');
        clusterInfoEl.classList.remove('hidden');
        clusterNameEl.textContent = info.name;

        // Fetch namespaces
        vscode.postMessage({ type: 'getNamespaces' });
        // Fetch initial pod list
        vscode.postMessage({ type: 'listPods' });
        vscode.postMessage({ type: 'listDeployments' });
    }

    function handleDisconnected() {
        isConnected = false;
        connectionBanner.className = 'banner banner-disconnected';
        bannerText.textContent = 'Not connected to a cluster';
        btnConnect.classList.remove('hidden');
        clusterInfoEl.classList.add('hidden');
        currentPods = [];
        currentDeployments = [];
        hideLoading();
    }

    function updateNamespaceSelect(data) {
        namespaceSelect.innerHTML = data.namespaces
            .map(ns => `<option value="${ns}" ${ns === data.current ? 'selected' : ''}>${ns}</option>`)
            .join('');
    }

    function renderPods(pods) {
        currentPods = pods;

        if (!pods || pods.length === 0) {
            podList.innerHTML = '<div class="empty-state"><span class="empty-icon">☸</span><p>No pods found in this namespace</p></div>';
            return;
        }

        podList.innerHTML = pods.map(pod => {
            const statusClass = getStatusClass(pod.phase);
            return `
                <div class="item-card" data-pod="${pod.name}">
                    <div class="item-card-header">
                        <span class="item-name">
                            <span>${getStatusDot(pod.phase)}</span>
                            ${escapeHtml(pod.name)}
                        </span>
                        <span class="item-status ${statusClass}">${escapeHtml(pod.status)}</span>
                    </div>
                    <div class="item-meta">
                        <span>📦 ${pod.containers.length} container(s)</span>
                        <span>🔄 ${pod.restarts} restarts</span>
                        <span>⏱ ${pod.age}</span>
                    </div>
                    <div class="item-actions">
                        <button class="btn btn-sm btn-secondary" onclick="viewPodLogs('${escapeHtml(pod.name)}')">📋 Logs</button>
                        <button class="btn btn-sm btn-secondary" onclick="execInPod('${escapeHtml(pod.name)}')">⌨ Shell</button>
                        <button class="btn btn-sm btn-danger" onclick="deletePod('${escapeHtml(pod.name)}')">🗑 Delete</button>
                    </div>
                </div>
            `;
        }).join('');

        // Update log and terminal selects
        updateLogPodSelect();
        updateTerminalPodSelect();
    }

    function renderDeployments(deployments) {
        currentDeployments = deployments;

        if (!deployments || deployments.length === 0) {
            deploymentList.innerHTML = '<div class="empty-state"><span class="empty-icon">📦</span><p>No deployments found</p></div>';
            return;
        }

        deploymentList.innerHTML = deployments.map(dep => `
            <div class="item-card" data-deployment="${dep.name}">
                <div class="item-card-header">
                    <span class="item-name">${escapeHtml(dep.name)}</span>
                    <span class="item-status ${dep.readyReplicas === dep.replicas ? 'status-running' : 'status-pending'}">
                        ${dep.readyReplicas}/${dep.replicas} ready
                    </span>
                </div>
                <div class="item-meta">
                    <span>🐳 ${escapeHtml(dep.image.split('/').pop())}</span>
                    <span>📊 ${dep.strategy}</span>
                    <span>⏱ ${dep.age}</span>
                </div>
                <div class="item-actions">
                    <button class="btn btn-sm btn-secondary" onclick="scaleDeployment('${escapeHtml(dep.name)}', ${dep.replicas})">📏 Scale</button>
                    <button class="btn btn-sm btn-secondary" onclick="rollbackDeployment('${escapeHtml(dep.name)}')">↩ Rollback</button>
                    <button class="btn btn-sm btn-danger" onclick="deleteDeployment('${escapeHtml(dep.name)}')">🗑 Delete</button>
                </div>
            </div>
        `).join('');

        // Update env deployment select
        updateEnvDeploymentSelect();
    }

    function renderLogs(logs) {
        if (!logs) {
            logViewer.innerHTML = '<div class="empty-state"><span class="empty-icon">📋</span><p>No logs available</p></div>';
            return;
        }

        const lines = logs.split('\n').filter(l => l.trim());
        logViewer.innerHTML = lines.map(line => {
            const parts = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z)\s(.*)$/);
            if (parts) {
                return `<span class="log-line"><span class="log-timestamp">${escapeHtml(parts[1])}</span>${escapeHtml(parts[2])}</span>`;
            }
            return `<span class="log-line">${escapeHtml(line)}</span>`;
        }).join('\n');

        logViewer.scrollTop = logViewer.scrollHeight;
    }

    function appendLogChunk(chunk) {
        const lines = chunk.split('\n').filter(l => l.trim());
        for (const line of lines) {
            const span = document.createElement('span');
            span.className = 'log-line';

            const parts = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z)\s(.*)$/);
            if (parts) {
                span.innerHTML = `<span class="log-timestamp">${escapeHtml(parts[1])}</span>${escapeHtml(parts[2])}`;
            } else {
                span.textContent = line;
            }

            logViewer.appendChild(span);
            logViewer.appendChild(document.createTextNode('\n'));
        }

        // Auto-scroll if following
        if (isFollowingLogs) {
            logViewer.scrollTop = logViewer.scrollHeight;
        }
    }

    function renderEnvVars(data) {
        if (!data.envVars || data.envVars.length === 0) {
            envList.innerHTML = '<div class="empty-state"><span class="empty-icon">⚙</span><p>No environment variables set</p></div>';
            return;
        }

        envList.innerHTML = data.envVars.map(env => `
            <div class="env-item">
                <div>
                    <span class="env-key">${escapeHtml(env.name)}</span>
                    <span class="env-source">${env.source}</span>
                </div>
                <div style="display: flex; align-items: center; gap: 6px;">
                    <span class="env-value" title="${escapeHtml(env.value)}">${escapeHtml(env.value)}</span>
                    <button class="btn-icon" onclick="deleteEnvVar('${escapeHtml(data.deployment)}', '${escapeHtml(env.name)}')" title="Delete">✕</button>
                </div>
            </div>
        `).join('');
    }

    // ─── Helper Functions ──────────────────────────────────────

    function updateLogPodSelect() {
        const runningPods = currentPods.filter(p => p.phase === 'Running');
        logPodSelect.innerHTML = '<option value="">Select a pod...</option>' +
            runningPods.map(p => `<option value="${p.name}">${p.name}</option>`).join('');
    }

    function updateTerminalPodSelect() {
        const runningPods = currentPods.filter(p => p.phase === 'Running');
        terminalPodSelect.innerHTML = '<option value="">Select a pod...</option>' +
            runningPods.map(p => `<option value="${p.name}">${p.name}</option>`).join('');
    }

    function updateEnvDeploymentSelect() {
        envDeploymentSelect.innerHTML = '<option value="">Select a deployment...</option>' +
            currentDeployments.map(d => `<option value="${d.name}">${d.name}</option>`).join('');
    }

    function getStatusClass(phase) {
        switch (phase) {
            case 'Running': return 'status-running';
            case 'Pending': return 'status-pending';
            case 'Failed': return 'status-failed';
            case 'Succeeded': return 'status-succeeded';
            default: return '';
        }
    }

    function getStatusDot(phase) {
        switch (phase) {
            case 'Running': return '🟢';
            case 'Pending': return '🟡';
            case 'Failed': return '🔴';
            case 'Succeeded': return '🔵';
            default: return '⚪';
        }
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function showLoading(text) {
        loadingText.textContent = text || 'Loading...';
        loadingOverlay.classList.remove('hidden');
    }

    function hideLoading() {
        loadingOverlay.classList.add('hidden');
    }

    // ─── Global Functions (called from inline onclick) ─────────
    window.viewPodLogs = function (podName) {
        // Switch to logs tab
        tabButtons.forEach(b => b.classList.remove('active'));
        tabContents.forEach(c => c.classList.remove('active'));
        document.querySelector('[data-tab="logs"]').classList.add('active');
        document.getElementById('tab-logs').classList.add('active');

        logPodSelect.value = podName;
        currentLogPod = podName;

        logViewer.innerHTML = '<div class="log-line" style="color: var(--vscode-descriptionForeground);">Loading logs...</div>';
        vscode.postMessage({
            type: 'getPodLogs',
            payload: {
                podName,
                follow: isFollowingLogs,
                timestamps: logTimestamps.checked,
                tailLines: 500
            }
        });
    };

    window.execInPod = function (podName) {
        vscode.postMessage({
            type: 'execShell',
            payload: { podName }
        });
    };

    window.deletePod = function (podName) {
        vscode.postMessage({
            type: 'deletePod',
            payload: { name: podName }
        });
    };

    window.scaleDeployment = function (name, currentReplicas) {
        const newReplicas = prompt(`Scale "${name}" to how many replicas? (current: ${currentReplicas})`);
        if (newReplicas !== null) {
            vscode.postMessage({
                type: 'scaleDeployment',
                payload: { name, replicas: parseInt(newReplicas) }
            });
        }
    };

    window.rollbackDeployment = function (name) {
        vscode.postMessage({
            type: 'rollbackDeployment',
            payload: { name }
        });
    };

    window.deleteDeployment = function (name) {
        vscode.postMessage({
            type: 'deleteDeployment',
            payload: { name }
        });
    };

    window.deleteEnvVar = function (deployment, key) {
        vscode.postMessage({
            type: 'deleteEnvVar',
            payload: { deployment, key }
        });
    };

    // ─── Initial Load ──────────────────────────────────────────
    // Try to connect on initial load
    vscode.postMessage({ type: 'getClusterInfo' });
})();
