# Local Kubernetes deployment

Runbook for the local kind cluster, the application manifests, and the Argo CD
GitOps deployment.

## Prerequisites

- Docker (with a working Kubernetes-friendly VM)
- `kind`, `kubectl`, `helm`

## 1. Cluster

One control plane and two workers. Host ports 80/443 are published so the
ingress controller can serve traffic on the host.

```sh
kind create cluster --config k8s/cluster/kind-config.yaml --wait 180s
kubectl get nodes
```

## 2. Ingress controller

```sh
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm repo update ingress-nginx
helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx \
  --namespace ingress-nginx --create-namespace \
  --values k8s/ingress-nginx/values.yaml --wait
```

## 3. Application manifests

```sh
kubectl apply -k k8s/app
kubectl rollout status deployment/app -n app
```

The Deployment pulls the public multi-arch image `docker.io/adaeriv/app:latest`
(2 replicas, spread across the workers) and is served at
<http://app.localhost> through an Ingress.

## 4. Argo CD

```sh
helm repo add argo https://argoproj.github.io/argo-helm
helm repo update argo
helm upgrade --install argocd argo/argo-cd --version 10.20.2 \
  --namespace argocd --create-namespace \
  --values k8s/argocd/values.yaml --wait
kubectl apply -f k8s/argocd/application.yaml
```

Argo CD watches this repository (`k8s/app` on `main`) and syncs automatically
(prune + self-heal). Once the `Application` is healthy it owns the app
resources, so manual `kubectl apply -k k8s/app` is only needed for local
bootstrapping.

## Access

| Service | URL | Credentials |
| --- | --- | --- |
| App | <http://app.localhost> | none |
| Argo CD UI | <http://argocd.localhost> | `admin` / `kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' \| base64 -d` |

## Image updates (GitOps)

Argo CD syncs on Git changes, not on registry changes. To make new images roll
out automatically:

1. CI builds and pushes `docker.io/<user>/app:<commit-sha>` (multi-arch).
2. CI rewrites `images.newTag` in `k8s/app/kustomization.yaml` to that SHA and
   commits it back to `main`.
3. Argo CD sees the new commit and syncs the Deployment.

`:latest` is still published for convenience but is never deployed. The
write-back commit only touches `k8s/**`, which is outside the workflow's paths
filter, so it does not retrigger a build.

## Notes

- The image is multi-arch (`linux/amd64`, `linux/arm64`); the CI workflow in
  `.github/workflows/dockerhub-image-push.yaml` builds and pushes both.
- The app container runs as uid 100 / gid 101 (`spring`) with a read-only root
  filesystem and a writable `/tmp` emptyDir.
