# Cloud Deploy - IDE Extension for Kubernetes Deployment

A powerful VS Code extension that simplifies the deployment of microservices to Kubernetes clusters. Built with TypeScript and the VS Code Extension API, it provides a rich side-panel interface for managing your cloud deployments without leaving the IDE.

## Features

### ☸ Kubernetes Cluster Management
- Connect to any Kubernetes cluster via kubeconfig
- Switch between multiple contexts and namespaces
- Real-time pod status monitoring with auto-refresh

### 📋 Real-Time Pod Logs
- Stream live logs from any pod with follow mode
- Search and filter log output
- Timestamp display toggle
- One-click log access from pod cards

### ⌨ Container Shell Execution
- Open interactive shell sessions in any container
- Multi-container pod support with container selection
- Configurable default shell (`/bin/sh`, `/bin/bash`, `/bin/zsh`)
- Sessions run in VS Code's integrated terminal

### ⚙ Environment Variable Management
- View, add, update, and delete env vars on deployments
- ConfigMap and Secret source indicators
- Inline editing with instant deployment updates

### ▲ Deployment Management
- Deploy microservices from the UI (image, replicas, port, resource limits)
- Deploy from YAML manifests
- Scale deployments up/down
- One-click rollback
- Automatic ClusterIP service creation

### 🔐 Secure Authentication
- Encrypted credential storage via VS Code SecretStorage API
- Multi-provider support: AWS EKS, GCP GKE, Azure AKS
- Custom kubeconfig support
- Credentials encrypted at rest by OS keychain

## Architecture

```
┌─────────────────────────────────────────────────┐
│                  VS Code Extension              │
│                                                 │
│  ┌───────────┐   ┌──────────────────────────┐  │
│  │ Extension │   │    Sidebar Webview        │  │
│  │   Host    │◄──┤  (HTML/CSS/JS Panel)      │  │
│  │           │──►│  - Pod List & Status      │  │
│  │           │   │  - Log Viewer             │  │
│  │           │   │  - Shell Terminal          │  │
│  │           │   │  - Env Var Editor          │  │
│  │           │   │  - Deploy Controls         │  │
│  └─────┬─────┘   └──────────────────────────┘  │
│        │                                        │
│  ┌─────▼─────────────────────────────────────┐  │
│  │           Core Services Layer             │  │
│  │  ┌──────────┐ ┌────────────┐ ┌─────────┐ │  │
│  │  │  Auth    │ │  K8s       │ │  Shell   │ │  │
│  │  │ Manager  │ │ Client     │ │ Executor │ │  │
│  │  │(SecretAPI)│ │(@k8s/node) │ │(k8s exec)│ │  │
│  │  └──────────┘ └────────────┘ └─────────┘ │  │
│  └───────────────────────────────────────────┘  │
│        │              │              │          │
└────────┼──────────────┼──────────────┼──────────┘
         │              │              │
    ┌────▼────┐   ┌─────▼─────┐  ┌────▼────┐
    │  Cloud  │   │Kubernetes │  │Container│
    │Provider │   │  Cluster  │  │  Shell  │
    │  APIs   │   │   API     │  │ Session │
    └─────────┘   └───────────┘  └─────────┘
```

## Project Structure

```
├── src/
│   ├── extension.ts              # Entry point, command & view registration
│   ├── auth/
│   │   ├── authManager.ts        # Secure credential storage (SecretStorage API)
│   │   └── providers.ts          # Cloud provider types & configs
│   ├── kubernetes/
│   │   ├── clusterManager.ts     # Kubeconfig & context management
│   │   ├── podManager.ts         # Pod operations & log streaming
│   │   ├── deploymentManager.ts  # Deployment CRUD & scaling
│   │   ├── envManager.ts         # Environment variable management
│   │   └── shellExecutor.ts      # Container exec via Pseudoterminal
│   └── views/
│       ├── sidebarProvider.ts    # WebviewViewProvider implementation
│       └── messageHandler.ts     # Webview ↔ Extension message routing
├── media/
│   ├── sidebar.css               # VS Code themed sidebar styles
│   ├── sidebar.js                # Client-side webview logic
│   └── cloud-deploy.svg          # Activity bar icon
├── package.json                  # Extension manifest
└── tsconfig.json                 # TypeScript configuration
```

## Installation

1. Clone this repository
2. Run `npm install` to install dependencies
3. Run `npm run compile` to build the extension
4. Press `F5` in VS Code to launch the Extension Development Host

## Configuration

| Setting | Default | Description |
|---------|---------|-------------|
| `cloudDeploy.defaultNamespace` | `default` | Default Kubernetes namespace |
| `cloudDeploy.kubeconfigPath` | `""` | Custom kubeconfig path |
| `cloudDeploy.logTailLines` | `500` | Number of log lines to fetch |
| `cloudDeploy.autoRefreshInterval` | `10000` | Auto-refresh interval (ms) |
| `cloudDeploy.defaultShell` | `/bin/sh` | Default shell for exec |

## Commands

| Command | Description |
|---------|-------------|
| `Cloud Deploy: Authenticate` | Connect to a cloud provider |
| `Cloud Deploy: Deploy Microservice` | Deploy a new service |
| `Cloud Deploy: View Pod Logs` | Open pod log viewer |
| `Cloud Deploy: Execute Shell` | Open container shell |
| `Cloud Deploy: Manage Environment Variables` | Edit deployment env vars |
| `Cloud Deploy: Switch Kubernetes Context` | Change cluster context |
| `Cloud Deploy: Refresh Pod List` | Refresh pod status |

## Tech Stack

- **TypeScript** — Type-safe extension development
- **VS Code Extension API** — Views, commands, terminals, secret storage
- **@kubernetes/client-node** — Official K8s client for Node.js
- **Webview API** — Rich sidebar UI with HTML/CSS/JS

## License

MIT
