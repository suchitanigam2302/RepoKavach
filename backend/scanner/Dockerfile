# The four scanners plus git. Every scan step runs in its own locked-down container made from this image.
FROM python:3.12-slim-bookworm
ARG TRIVY=0.77.0 GITLEAKS=8.30.1
RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates && rm -rf /var/lib/apt/lists/*
# Official release files, checked against their published checksums.
RUN set -eu; cd /tmp; \
  case "$(dpkg --print-architecture)" in amd64) T=64bit G=x64;; arm64) T=ARM64 G=arm64;; *) echo "Unsupported processor" >&2; exit 1;; esac; \
  get() { curl -fsSLO "$1/$2"; curl -fsSL "$1/$3" | grep " $2\$" | sha256sum -c -; tar -xzf "$2" -C /usr/local/bin "$4"; rm "$2"; }; \
  get "https://github.com/aquasecurity/trivy/releases/download/v$TRIVY" "trivy_${TRIVY}_Linux-${T}.tar.gz" "trivy_${TRIVY}_checksums.txt" trivy; \
  get "https://github.com/gitleaks/gitleaks/releases/download/v$GITLEAKS" "gitleaks_${GITLEAKS}_linux_${G}.tar.gz" "gitleaks_${GITLEAKS}_checksums.txt" gitleaks
RUN pip install --no-cache-dir --disable-pip-version-check semgrep==1.190.0 bandit==1.9.4
RUN useradd -u 1000 -m scanner && mkdir -p /cache && chown scanner /cache
USER scanner
WORKDIR /work
