# k8s-assessment

Spring Boot application (`src/`) deployed to a local [kind](https://kind.sigs.k8s.io/)
cluster and managed by Argo CD.

This runbook rebuilds the whole environment from scratch. Every command is meant
to work on a clean machine with only the prerequisites below.

## Prerequisites

- Docker running (Docker Desktop, OrbStack, or Colima)
- `kind`, `kubectl`, `helm`
- Host ports **80** and **443** free (published by the kind control plane)
- This repository cloned; run every command from the repository root

## Run locally (without Kubernetes)

The API also runs directly from Maven, before any cluster exists. This is the
quickest way to exercise the endpoints on <http://localhost:8080>.

```sh
cd src
./mvnw -B -ntp verify            # compile + run the test suite
./mvnw -B -ntp spring-boot:run   # foreground server on :8080
```

Or run the packaged jar:

```sh
cd src
./mvnw -B -ntp -DskipTests package
java -jar target/app-0.0.1-SNAPSHOT.jar
```

Verify while it is running (the dashboard at `/` polls both endpoints):

```sh
curl -s http://localhost:8080/api/health       # {"status":"UP",...}
curl -s http://localhost:8080/actuator/health  # {"status":"UP"}
open http://localhost:8080/
```

Override the port with `--server.port=9090` (`-Dspring-boot.run.arguments=--server.port=9090`
for the Maven goal) and stop the server with `Ctrl+C`. The local run is fully
independent of the kind cluster, ingress and Argo CD described below.

## 1. Create the cluster

One control plane and two workers. Host ports 80/443 are published so the
ingress controller can serve traffic on the host.

```sh
kind create cluster --config k8s/cluster/kind-config.yaml --wait 180s
kubectl get nodes
```

Verify: three nodes (`assessment-control-plane`, `assessment-worker`,
`assessment-worker2`) are `Ready`, and the context is `kind-assessment`.

## 2. Ingress controller

```sh
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm repo update ingress-nginx
helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx \
  --namespace ingress-nginx --create-namespace \
  --values k8s/ingress-nginx/values.yaml --wait
```

Verify: the controller pod is `Running`, and this returns **404** (nginx default
backend, which proves host port 80 reaches the controller):

```sh
kubectl get pods -n ingress-nginx
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1/
```

## 3. Application manifests

```sh
kubectl apply -k k8s/app
kubectl rollout status deployment/app -n app
```

The Deployment runs two replicas spread across the workers and is served at
<http://app.localhost>. The image is `docker.io/adaeriv/app` with an **immutable
commit tag**, pinned in `k8s/app/kustomization.yaml` (`images.newTag`); CI keeps
that tag current. `:latest` is published but never deployed.

Verify: both pods are `1/1 Running` on different nodes, and these return `UP`:

```sh
kubectl get pods -n app -o wide
curl -s http://app.localhost/api/health
curl -s http://app.localhost/actuator/health
```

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
with prune + self-heal. Applying the manifests in step 3 is only bootstrap: once
the `Application` is healthy it owns those resources.

Verify: force a reconciliation and wait for `Synced` / `Healthy`:

```sh
kubectl annotate application app -n argocd argocd.argoproj.io/refresh=normal --overwrite
kubectl get application app -n argocd
```

Without the forced refresh, Argo CD polls Git roughly every 3 minutes.

## Access

| Service | URL | Credentials |
| --- | --- | --- |
| App | <http://app.localhost> | none |
| Argo CD UI | <http://argocd.localhost> | `admin` (password below) |

Argo CD initial admin password:

```sh
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d; echo
```

Both hostnames resolve to loopback on macOS/Linux, so no `/etc/hosts` entry is
needed. Use `http://` — there is no TLS certificate for these hosts.

Quick end-to-end check:

```sh
curl -s -o /dev/null -w 'app: %{http_code}\n' http://app.localhost/
curl -s -o /dev/null -w 'argocd: %{http_code}\n' http://argocd.localhost/
```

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

## Screenshots

`screenshots/` holds the end-to-end evidence, captured on 2026-12-01 at
18:48-18:55 IST. Every image has a caption bar with its step number and the
capture timestamp.

| File | Shows |
| --- | --- |
| `01-spring-boot-localhost-8080.png` | Spring Boot on `localhost:8080`: `/api/health` body, `HTTP 200`, listener, Tomcat startup |
| `02-docker-multi-stage-build.png` | `docker build` exporting the image, plus the resulting image ID and size |
| `03-dockerhub-registry-tags.png` | Docker Hub tags pushed by CI (commit SHA + `latest`, amd64/arm64) |
| `04-github-actions-pipeline.png` | GitHub Actions run: build, test, multi-arch push, tag write-back |
| `05-kubectl-apply-and-rollout.png` | `kubectl apply -k k8s/app` output and `kubectl rollout status` |
| `06-running-pods.png` | Three kind nodes and 2/2 pods `Running`, one per worker |
| `07-service-and-ingress.png` | Service, endpoints and ingress exposure |
| `08-argocd-ui-synced.png` | Argo CD UI: `Synced`, `Healthy`, auto sync enabled, resource tree |
| `09-app-homepage.png` | Homepage served through the ingress at `http://app.localhost/` |
| `10-api-health-endpoint.png` | `/api/health` over the ingress: headers plus `status: UP` body |
| `11-argocd-synced-cli.png` | Argo CD Application via `kubectl` (sync status, revision, auto-sync policy) |
| `12-git-history.png` | Commit history including the CI image-tag write-back commit |

## Teardown

```sh
kind delete cluster --name assessment
```

## Notes

- The image is multi-arch (`linux/amd64`, `linux/arm64`); the workflow in
  `.github/workflows/dockerhub-image-push.yaml` builds and pushes both. On Apple
  Silicon an amd64-only image would fail with `no match for platform`.
- The app container runs as uid 100 / gid 101 (`spring`) with a non-root,
  read-only root filesystem and a writable `/tmp` emptyDir.
- `runAsNonRoot` alone is not enough for this image because `USER spring` is
  non-numeric; the pod spec pins the numeric ids.
