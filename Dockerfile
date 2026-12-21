ARG LANGUAGES="go rust python playwright"
ARG GO_VERSION=1.27.5
ARG GOPLS_VERSION=0.25.0

FROM node:22-bookworm-slim AS frontend
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN npm ci --prefix frontend
COPY frontend/ ./frontend/
COPY contract/fixtures/ ./contract/fixtures/
COPY internal/session/testdata/ ./internal/session/testdata/
RUN npm run build --prefix frontend

FROM golang:1.26-bookworm AS go-build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=frontend /src/frontend/dist ./frontend/dist
ARG TARGETOS=linux
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/omo-webchat ./cmd/server \
 && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/omo-webchat-supervisor ./cmd/omo-webchat-supervisor \
 && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/omo-tool-auth-helper ./cmd/omo-tool-auth-helper

# gopls is cross-compiled on the build machine: compiled under arm64 emulation
# it alone takes about 15 minutes. It is only built when LANGUAGES has go.
FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-bookworm AS gopls
ARG TARGETOS=linux
ARG TARGETARCH
ARG LANGUAGES
ARG GOPLS_VERSION
RUN mkdir -p /out/bin \
 && case " $LANGUAGES " in *" go "*) \
   CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" GOTOOLCHAIN=local GOFLAGS=-modcacherw GOPATH=/tmp/gopath \
     go install "golang.org/x/tools/gopls@v${GOPLS_VERSION}" \
   && install -m 0755 "$(find /tmp/gopath/bin -type f -name gopls)" /out/bin/gopls ;; \
 esac

FROM node:24-bookworm-slim AS node-runtime

FROM debian:stable-slim AS runtime
ARG OMO_VERSION=5.1.135
ARG BUN_VERSION=1.4.2
ARG GH_VERSION=2.106.1
ARG GLAB_VERSION=1.136.0
ARG GT_VERSION=2.1.0
ARG AWS_SIGNING_HELPER_VERSION=1.8.6
ARG EXTRA_TOOLS=""
ARG LANGUAGES
ARG GO_VERSION
ARG GOLANGCI_LINT_VERSION=2.16.0
ARG RUST_VERSION=1.100.1
ARG UV_VERSION=0.13.14
ARG PYTEST_VERSION=9.0.2
ARG RUFF_VERSION=0.14.8
ARG MYPY_VERSION=1.19.1
ARG BASEDPYRIGHT_VERSION=1.40.2
ARG PLAYWRIGHT_VERSION=1.66.0
ARG PNPM_VERSION=12.28.0
# typescript-language-server drives tsserver, which TypeScript 7 no longer ships.
ARG TYPESCRIPT_VERSION=6.0.3
ARG TYPESCRIPT_LANGUAGE_SERVER_VERSION=6.1.0
ARG TARGETARCH
ENV DEBIAN_FRONTEND=noninteractive
ENV TH_MANAGED_BY_IMAGE=1
ENV PLAYWRIGHT_BROWSERS_PATH=/usr/local/share/ms-playwright
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN set -eu; \
 for extra_tool in $EXTRA_TOOLS; do \
   case "$extra_tool" in gcloud|aws|podman|display) ;; *) echo "Unknown EXTRA_TOOLS token: $extra_tool (supported: gcloud aws podman display)" >&2; exit 1 ;; esac; \
 done; \
 for language in $LANGUAGES; do \
   case "$language" in go|rust|python|playwright) ;; *) echo "Unknown LANGUAGES token: $language (supported: go rust python playwright)" >&2; exit 1 ;; esac; \
 done; \
 apt-get update \
 && apt-get install -y --no-install-recommends tini acl passwd git bash util-linux procps ca-certificates libstdc++6 openssh-client curl jq ripgrep unzip make xz-utils btrfs-progs \
 && case " $EXTRA_TOOLS " in *" gcloud "*|*" aws "*) apt-get install -y --no-install-recommends gnupg ;; esac \
 && case " $EXTRA_TOOLS " in *" podman "*) apt-get install -y --no-install-recommends podman uidmap catatonit podman-docker docker-compose ;; esac \
 && case " $EXTRA_TOOLS " in *" display "*) apt-get install -y --no-install-recommends \
      xvfb xauth x11-utils xdotool ffmpeg fonts-liberation fonts-dejavu-core fonts-noto-color-emoji \
      libnss3 libnspr4 libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libcups2t64 libdrm2 libdbus-1-3 \
      libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2t64 libgtk-3-0t64 ;; esac \
 && ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && npm install --global --no-audit --no-fund --allow-scripts=bun,omo-ai,esbuild,@google/genai,protobufjs "bun@${BUN_VERSION}" "omo-ai@${OMO_VERSION}" \
 && cli_dir="$(mktemp -d)" \
 && case "$TARGETARCH" in amd64) cli_arch=amd64 ;; arm64) cli_arch=arm64 ;; *) echo "Unsupported TARGETARCH for developer CLIs: $TARGETARCH" >&2; exit 1 ;; esac \
 && gh_archive="gh_${GH_VERSION}_linux_${cli_arch}.tar.gz" \
 && glab_archive="glab_${GLAB_VERSION}_linux_${cli_arch}.tar.gz" \
 && gt_archive="gitea-cli-${GT_VERSION}-linux-${cli_arch}.xz" \
 && curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_checksums.txt" -o "$cli_dir/gh-checksums.txt" \
 && curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/${gh_archive}" -o "$cli_dir/$gh_archive" \
 && grep -E "^[[:xdigit:]]{64}  ${gh_archive}$" "$cli_dir/gh-checksums.txt" > "$cli_dir/gh.sha256" \
 && (cd "$cli_dir" && sha256sum -c gh.sha256) \
 && tar -xzf "$cli_dir/$gh_archive" -C "$cli_dir" \
 && install -d -m 0755 /usr/local/libexec \
 && install -m 0755 "$cli_dir/gh_${GH_VERSION}_linux_${cli_arch}/bin/gh" /usr/local/libexec/gh \
 && curl -fsSL "https://gitlab.com/gitlab-org/cli/-/releases/v${GLAB_VERSION}/downloads/checksums.txt" -o "$cli_dir/glab-checksums.txt" \
 && curl -fsSL "https://gitlab.com/gitlab-org/cli/-/releases/v${GLAB_VERSION}/downloads/${glab_archive}" -o "$cli_dir/$glab_archive" \
 && grep -E "^[[:xdigit:]]{64}  ${glab_archive}$" "$cli_dir/glab-checksums.txt" > "$cli_dir/glab.sha256" \
 && (cd "$cli_dir" && sha256sum -c glab.sha256) \
 && tar -xzf "$cli_dir/$glab_archive" -C "$cli_dir" \
 && install -m 0755 "$cli_dir/bin/glab" /usr/local/libexec/glab \
 && curl -fsSL "https://gitea.com/gitea/cli/releases/download/v${GT_VERSION}/${gt_archive}" -o "$cli_dir/$gt_archive" \
 && curl -fsSL "https://gitea.com/gitea/cli/releases/download/v${GT_VERSION}/${gt_archive}.sha256" -o "$cli_dir/gt.sha256" \
 && (cd "$cli_dir" && sha256sum -c gt.sha256) \
 && xz -dc "$cli_dir/$gt_archive" > /usr/local/bin/gt \
 && chmod 0755 /usr/local/bin/gt \
 && for extra_tool in $EXTRA_TOOLS; do \
   case "$extra_tool" in \
     gcloud) \
       curl -fsSL https://packages.cloud.google.com/apt/doc/apt-key.gpg | gpg --dearmor -o /usr/share/keyrings/cloud.gpg \
       && printf '%s\n' 'deb [signed-by=/usr/share/keyrings/cloud.gpg] https://packages.cloud.google.com/apt cloud-sdk main' > /etc/apt/sources.list.d/google-cloud-sdk.list \
       && apt-get update \
       && apt-get install -y --no-install-recommends google-cloud-cli ;; \
     aws) \
       printf '%s\n' \
         '-----BEGIN PGP PUBLIC KEY BLOCK-----' \
         '' \
         'mQINBF2Cr7UBEADJZHcgusOJl7ENSyumXh85z0TRV0xJorM2B/JL0kHOyigQluUG' \
         'ZMLhENaG0bYatdrKP+3H91lvK050pXwnO/R7fB/FSTouki4ciIx5OuLlnJZIxSzx' \
         'PqGl0mkxImLNbGWoi6Lto0LYxqHN2iQtzlwTVmq9733zd3XfcXrZ3+LblHAgEt5G' \
         'TfNxEKJ8soPLyWmwDH6HWCnjZ/aIQRBTIQ05uVeEoYxSh6wOai7ss/KveoSNBbYz' \
         'gbdzoqI2Y8cgH2nbfgp3DSasaLZEdCSsIsK1u05CinE7k2qZ7KgKAUIcT/cR/grk' \
         'C6VwsnDU0OUCideXcQ8WeHutqvgZH1JgKDbznoIzeQHJD238GEu+eKhRHcz8/jeG' \
         '94zkcgJOz3KbZGYMiTh277Fvj9zzvZsbMBCedV1BTg3TqgvdX4bdkhf5cH+7NtWO' \
         'lrFj6UwAsGukBTAOxC0l/dnSmZhJ7Z1KmEWilro/gOrjtOxqRQutlIqG22TaqoPG' \
         'fYVN+en3Zwbt97kcgZDwqbuykNt64oZWc4XKCa3mprEGC3IbJTBFqglXmZ7l9ywG' \
         'EEUJYOlb2XrSuPWml39beWdKM8kzr1OjnlOm6+lpTRCBfo0wa9F8YZRhHPAkwKkX' \
         'XDeOGpWRj4ohOx0d2GWkyV5xyN14p2tQOCdOODmz80yUTgRpPVQUtOEhXQARAQAB' \
         'tCFBV1MgQ0xJIFRlYW0gPGF3cy1jbGlAYW1hem9uLmNvbT6JAlQEEwEIAD4CGwMF' \
         'CwkIBwIGFQoJCAsCBBYCAwECHgECF4AWIQT7Xbd/1cEYuAURraimMQrMRnJHXAUC' \
         'akV0ygUJDqP4lQAKCRCmMQrMRnJHXFHjD/9eyZLYcKuQOlLvtqSDtUBiEZf6ZZjM' \
         'i3ygYH8rJNtuToUH+HvSpe819urJCquXhDrlK6N+aqW0hCLtNABJG/vsafIgvIYJ' \
         'hSGgpgtNnQyMV1jViRWqPjbouw8OkYKBThUfT1i2Y+wn58ifs6ODBCmTexWtXspA' \
         'Si+Gt49xDOW0APmbOPnI+a4HJW6tVEo6MWS0WjzpiBayR3d1A4pt4YrPfSdDgpLo' \
         'h2SLQqlRqvvVZJaWBjhkErNFpfsBA06sDcPEOb0G8LBUbR4WOcdvhe5LubJbZuxC' \
         'AG9kNPCVeQP1ixwjgjXKysaxeQ6rv0VzIQgRp6tLVLWhy6AKDNvLjFSsmXZ1Wl08' \
         'Y/RlOHXlzLuQMRE6sR1wOdRxc9TsrNWTGiBK65cvSWOy03JeBkQQ8pesqltiyxI9' \
         'U21kkgiXtTSKNGfKK8pO27D81YANhRqPK7iTp6kuFiY2WtOg90KTMNlIT+Ff85Y2' \
         'b1rHj6Z0SrCkJujhWk3IBPic/wJgz01LEc/OAdUPlby90RJZcIBhSlWhT7mXnXIO' \
         'c0HWlNQrns2s3CTyYwZSiSlYe9ApeLwhjDo8NhbFuCAy61l6O5UsR4AfZxx/rGKv' \
         '2wFb1/RN/P4gNe6vmxZAPjR0AQcwD3tc2McimOLr/22kmPz8IH3I0X7WoSFr0Biz' \
         'E91G7bb0hOb/cA==' \
         '=knv7' \
         '-----END PGP PUBLIC KEY BLOCK-----' > "$cli_dir/aws-cli-public-key.asc" \
       && test "$(gpg --show-keys --with-colons "$cli_dir/aws-cli-public-key.asc" | awk -F: '$1 == "fpr" {print $10; exit}')" = FB5DB77FD5C118B80511ADA8A6310ACC4672475C \
       && gpg --batch --import "$cli_dir/aws-cli-public-key.asc" \
       && case "$TARGETARCH" in amd64) aws_arch=x86_64 ;; arm64) aws_arch=aarch64 ;; *) echo "Unsupported TARGETARCH for AWS CLI: $TARGETARCH" >&2; exit 1 ;; esac \
       && curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${aws_arch}.zip" -o "$cli_dir/awscliv2.zip" \
       && curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${aws_arch}.zip.sig" -o "$cli_dir/awscliv2.zip.sig" \
       && gpg --batch --verify "$cli_dir/awscliv2.zip.sig" "$cli_dir/awscliv2.zip" \
       && unzip -q "$cli_dir/awscliv2.zip" -d "$cli_dir" \
       && "$cli_dir/aws/install" --install-dir /usr/local/aws-cli --bin-dir /usr/local/libexec \
       && case "$TARGETARCH" in \
            amd64) signing_arch=X86_64; signing_sha=3553fdc515e5682541a9ebdd37031ec7f461169aa13ccbb6fbd5b7259644113d ;; \
            arm64) signing_arch=Aarch64; signing_sha=b8a1800a9f483674a376170e1eabc0796a4ad3b7ac048670de9346975e9925dc ;; \
          esac \
       && curl -fsSL "https://rolesanywhere.amazonaws.com/releases/${AWS_SIGNING_HELPER_VERSION}/${signing_arch}/Linux/Amzn2023/aws_signing_helper" -o "$cli_dir/aws_signing_helper" \
       && printf '%s  %s\n' "$signing_sha" "$cli_dir/aws_signing_helper" | sha256sum -c - \
       && install -m 0755 "$cli_dir/aws_signing_helper" /usr/local/libexec/aws_signing_helper ;; \
   esac; \
 done \
 && rm -rf /root/.npm \
 && rm -rf "$cli_dir" /root/.gnupg \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system omo-webchat \
 && useradd --system --home-dir /var/lib/omo-webchat --no-create-home --gid omo-webchat --shell /usr/sbin/nologin webchat \
 && install -d -o root -g omo-webchat -m 0750 /etc/omo-webchat /run/omo-webchat \
 && install -d -o webchat -g omo-webchat -m 0700 /run/omo-webchat/tmp \
 && install -d -o root -g root -m 0711 /home/omo \
 && install -d -o webchat -g omo-webchat -m 0750 /var/lib/omo-webchat \
 && install -d -o root -g omo-webchat -m 0711 /projects \
 && install -d -o root -g root -m 0755 /run/user \
 && sed -i -E '/^#?[[:space:]]*SUB_[UG]ID_COUNT/d' /etc/login.defs \
 && printf 'SUB_UID_COUNT 0\nSUB_GID_COUNT 0\n' >> /etc/login.defs \
 && chmod 0755 /tmp /var/tmp /run/lock
RUN set -eu; \
 chmod 1777 /tmp; \
 languages=" $LANGUAGES "; \
 case "$languages" in *" go "*|*" rust "*|*" python "*) \
   apt-get update \
   && apt-get install -y --no-install-recommends build-essential pkg-config libc6-dev ;; \
 esac; \
 case "$languages" in *" python "*) \
   apt-get install -y --no-install-recommends python3 python3-venv python3-pip ;; \
 esac; \
 case "$languages" in *" go "*) \
   case "$TARGETARCH" in amd64) go_arch=amd64; cli_arch=amd64 ;; arm64) go_arch=arm64; cli_arch=arm64 ;; *) echo "Unsupported TARGETARCH for Go tooling: $TARGETARCH" >&2; exit 1 ;; esac; \
   language_dir="$(mktemp -d)"; \
   go_archive="go${GO_VERSION}.linux-${go_arch}.tar.gz"; \
   curl -fsSL "https://go.dev/dl/${go_archive}" -o "$language_dir/$go_archive"; \
   curl -fsSL "https://go.dev/dl/?mode=json&include=all" -o "$language_dir/go-releases.json"; \
   go_sha="$(jq -r --arg filename "$go_archive" '.[] | .files[] | select(.filename == $filename) | .sha256' "$language_dir/go-releases.json")"; \
   (cd "$language_dir" && printf '%s  %s\n' "$go_sha" "$go_archive" | sha256sum -c -); \
   tar -xzf "$language_dir/$go_archive" -C /usr/local; \
   golangci_archive="golangci-lint-${GOLANGCI_LINT_VERSION}-linux-${cli_arch}.tar.gz"; \
   curl -fsSL "https://github.com/golangci/golangci-lint/releases/download/v${GOLANGCI_LINT_VERSION}/golangci-lint-${GOLANGCI_LINT_VERSION}-checksums.txt" -o "$language_dir/golangci-checksums.txt"; \
   curl -fsSL "https://github.com/golangci/golangci-lint/releases/download/v${GOLANGCI_LINT_VERSION}/${golangci_archive}" -o "$language_dir/$golangci_archive"; \
   grep -E "^[[:xdigit:]]{64}  ${golangci_archive}$" "$language_dir/golangci-checksums.txt" > "$language_dir/golangci.sha256"; \
   (cd "$language_dir" && sha256sum -c golangci.sha256); \
   tar -xzf "$language_dir/$golangci_archive" -C "$language_dir"; \
   install -m 0755 "$language_dir/golangci-lint-${GOLANGCI_LINT_VERSION}-linux-${cli_arch}/golangci-lint" /usr/local/bin/golangci-lint; \
   rm -rf "$language_dir"; \
 esac; \
 case "$languages" in *" rust "*) \
   case "$TARGETARCH" in amd64) rust_triple=x86_64-unknown-linux-gnu ;; arm64) rust_triple=aarch64-unknown-linux-gnu ;; *) echo "Unsupported TARGETARCH for Rust tooling: $TARGETARCH" >&2; exit 1 ;; esac; \
   language_dir="$(mktemp -d)"; \
   curl -fsSL "https://static.rust-lang.org/rustup/dist/${rust_triple}/rustup-init" -o "$language_dir/rustup-init"; \
   curl -fsSL "https://static.rust-lang.org/rustup/dist/${rust_triple}/rustup-init.sha256" -o "$language_dir/rustup-init.sha256"; \
   (cd "$language_dir" && sha256sum -c rustup-init.sha256); \
   chmod 0755 "$language_dir/rustup-init"; \
   RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo "$language_dir/rustup-init" -y --no-modify-path --profile minimal --default-toolchain "$RUST_VERSION" --component rustfmt --component clippy --component rust-analyzer; \
   for rust_tool in cargo cargo-clippy cargo-fmt rustc rustdoc rustup rust-analyzer; do ln -s "/usr/local/cargo/bin/$rust_tool" "/usr/local/bin/$rust_tool"; done; \
   rm -rf "$language_dir"; \
 esac; \
 case "$languages" in *" python "*) \
   case "$TARGETARCH" in amd64) uv_triple=x86_64-unknown-linux-gnu ;; arm64) uv_triple=aarch64-unknown-linux-gnu ;; *) echo "Unsupported TARGETARCH for uv: $TARGETARCH" >&2; exit 1 ;; esac; \
   language_dir="$(mktemp -d)"; \
   uv_archive="uv-${uv_triple}.tar.gz"; \
   curl -fsSL "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uv_archive}" -o "$language_dir/$uv_archive"; \
   curl -fsSL "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uv_archive}.sha256" -o "$language_dir/uv.sha256"; \
   (cd "$language_dir" && sha256sum -c uv.sha256); \
   tar -xzf "$language_dir/$uv_archive" -C "$language_dir"; \
   install -m 0755 "$language_dir/uv-${uv_triple}/uv" /usr/local/bin/uv; \
   install -m 0755 "$language_dir/uv-${uv_triple}/uvx" /usr/local/bin/uvx; \
   case "$languages" in *" python "*) \
     UV_TOOL_DIR=/usr/local/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin UV_CACHE_DIR="$language_dir/uv-cache" uv tool install --python /usr/bin/python3 "pytest==${PYTEST_VERSION}"; \
     UV_TOOL_DIR=/usr/local/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin UV_CACHE_DIR="$language_dir/uv-cache" uv tool install --python /usr/bin/python3 "ruff==${RUFF_VERSION}"; \
     UV_TOOL_DIR=/usr/local/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin UV_CACHE_DIR="$language_dir/uv-cache" uv tool install --python /usr/bin/python3 "mypy==${MYPY_VERSION}"; \
     UV_TOOL_DIR=/usr/local/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin UV_CACHE_DIR="$language_dir/uv-cache" uv tool install --python /usr/bin/python3 "basedpyright==${BASEDPYRIGHT_VERSION}" ;; \
   esac; \
   rm -rf "$language_dir"; \
 esac; \
 case "$languages" in *" playwright "*) \
   apt-get update; \
   npm install --global --no-audit --no-fund --allow-scripts=esbuild "playwright@${PLAYWRIGHT_VERSION}" "@playwright/test@${PLAYWRIGHT_VERSION}"; \
   install -d -m 0755 "$PLAYWRIGHT_BROWSERS_PATH"; \
   PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" /usr/local/bin/playwright install-deps chromium; \
   PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" /usr/local/bin/playwright install chromium; \
   chmod -R a+rX "$PLAYWRIGHT_BROWSERS_PATH"; \
 esac; \
 npm install --global --no-audit --no-fund "pnpm@${PNPM_VERSION}" \
   "typescript@${TYPESCRIPT_VERSION}" "typescript-language-server@${TYPESCRIPT_LANGUAGE_SERVER_VERSION}"; \
 rm -rf /var/lib/apt/lists/*; \
 chmod 0755 /tmp
COPY docker/ssh_known_hosts /etc/ssh/ssh_known_hosts
COPY --from=go-build /out/omo-webchat /usr/local/bin/omo-webchat
COPY --from=go-build /out/omo-webchat-supervisor /usr/local/bin/omo-webchat-supervisor
COPY --from=go-build /out/omo-tool-auth-helper /usr/local/bin/omo-tool-auth-helper
COPY --from=gopls /out/bin/ /usr/local/bin/
COPY docker/entrypoint.sh /usr/local/bin/omo-webchat-entrypoint
COPY internal/engineext/omo-webchat-processes.js /usr/local/lib/omo-webchat/omo-webchat-processes.js
COPY internal/engineext/omo-webchat-project-hooks.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks.js
COPY internal/engineext/omo-webchat-project-hooks-announce.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-announce.js
COPY internal/engineext/omo-webchat-project-hooks-baseline.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-baseline.js
COPY internal/engineext/omo-webchat-project-hooks-budget.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-budget.js
COPY internal/engineext/omo-webchat-project-hooks-provider.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-provider.js
COPY internal/engineext/omo-webchat-project-hooks-permissions.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-permissions.js
COPY internal/engineext/omo-webchat-project-hooks-reservations.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-reservations.js
COPY internal/engineext/omo-webchat-project-hooks-routing.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-routing.js
COPY internal/engineext/omo-webchat-project-hooks-lease.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-lease.js
COPY internal/engineext/omo-webchat-project-command.js /usr/local/lib/omo-webchat/omo-webchat-project-command.js
COPY internal/engineext/omo-webchat-project-hooks-context.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-context.js
COPY internal/engineext/omo-webchat-project-hooks-contract.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-contract.js
COPY internal/engineext/omo-webchat-project-hooks-conflicts.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-conflicts.js
COPY internal/engineext/omo-webchat-project-hooks-dedup.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-dedup.js
COPY internal/engineext/omo-webchat-project-hooks-knowledge.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-knowledge.js
COPY internal/engineext/omo-webchat-project-hooks-dependencies.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-dependencies.js
COPY internal/engineext/omo-webchat-project-hooks-environment.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-environment.js
COPY internal/engineext/omo-webchat-project-hooks-recovery.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-recovery.js
COPY internal/engineext/omo-webchat-project-hooks-snapshot.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-snapshot.js
COPY internal/engineext/omo-webchat-project-hooks-slice.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-slice.js
COPY internal/engineext/omo-webchat-project-hooks-trace.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-trace.js
COPY internal/engineext/omo-webchat-project-hooks-task-context.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-task-context.js
COPY internal/engineext/omo-webchat-project-hooks-quality.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-quality.js
COPY internal/engineext/omo-webchat-project-hooks-verification.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-verification.js
COPY internal/engineext/omo-webchat-project-hooks-scope.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-scope.js
COPY internal/engineext/omo-webchat-project-hooks-regression.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-regression.js
COPY internal/engineext/omo-webchat-project-hooks-artifacts.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-artifacts.js
COPY internal/engineext/omo-webchat-project-hooks-distill.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-distill.js
COPY internal/engineext/omo-webchat-project-hooks-decisions.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-decisions.js
COPY internal/engineext/omo-webchat-project-hooks-failure.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-failure.js
COPY internal/engineext/omo-webchat-project-hooks-retry.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-retry.js
COPY internal/engineext/omo-webchat-project-hooks-checkpoint.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-checkpoint.js
COPY internal/engineext/omo-webchat-project-hooks-release.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-release.js
COPY internal/engineext/omo-webchat-project-hooks-dependency.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-dependency.js
COPY internal/engineext/omo-webchat-project-hooks-worktree.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-worktree.js
COPY internal/engineext/omo-webchat-project-hooks-digest.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-digest.js
COPY internal/engineext/omo-webchat-project-hooks-memory.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-memory.js
COPY internal/engineext/omo-webchat-project-hooks-knowledge-index.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-knowledge-index.js
COPY internal/engineext/omo-webchat-project-hooks-final-quality.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-final-quality.js
COPY internal/engineext/omo-webchat-project-hooks-approval.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-approval.js
COPY internal/engineext/omo-webchat-project-hooks-git.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-git.js
COPY internal/engineext/omo-webchat-project-hooks-issue.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-issue.js
COPY internal/engineext/omo-webchat-project-hooks-cost.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-cost.js
COPY internal/engineext/omo-webchat-project-hooks-unfinished.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-unfinished.js
COPY internal/engineext/omo-webchat-project-hooks-architecture.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-architecture.js
COPY internal/engineext/omo-webchat-project-hooks-export.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-export.js
COPY internal/engineext/omo-webchat-project-hooks-notify.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-notify.js
COPY internal/engineext/omo-webchat-project-hooks-retrospective.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-retrospective.js
COPY internal/engineext/omo-webchat-hook-runner.js /usr/local/lib/omo-webchat/omo-webchat-hook-runner.js
COPY internal/engineext/omo-webchat-project-hooks-utils.js /usr/local/lib/omo-webchat/omo-webchat-project-hooks-utils.js
COPY internal/engineext/omo-webchat-project-http.js /usr/local/lib/omo-webchat/omo-webchat-project-http.js
COPY docker/gh-wrapper.sh /usr/local/bin/gh
COPY docker/glab-wrapper.sh /usr/local/bin/glab
COPY docker/aws-wrapper.sh /usr/local/bin/aws
COPY docker/gcloud-wrapper.sh /usr/local/bin/gcloud
COPY docker/containers.conf /usr/local/share/omo-webchat/containers.conf
COPY docker/podman-socket /usr/local/share/omo-webchat/podman-socket
COPY docker/with-display /usr/local/share/omo-webchat/with-display
RUN chmod 0755 /usr/local/bin/omo-webchat /usr/local/bin/omo-webchat-supervisor /usr/local/bin/omo-tool-auth-helper /usr/local/bin/omo-webchat-entrypoint \
 /usr/local/bin/gh /usr/local/bin/glab /usr/local/bin/aws /usr/local/bin/gcloud \
 && chown -R root:root /usr/local/lib/omo-webchat && chmod 0755 /usr/local/lib/omo-webchat \
 && chmod 0644 /usr/local/lib/omo-webchat/omo-webchat-processes.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-announce.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-baseline.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-budget.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-provider.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-permissions.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-reservations.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-routing.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-lease.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-command.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-context.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-contract.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-conflicts.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-dedup.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-knowledge.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-dependencies.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-environment.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-recovery.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-snapshot.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-slice.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-trace.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-task-context.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-quality.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-verification.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-scope.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-regression.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-artifacts.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-distill.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-decisions.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-failure.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-retry.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-checkpoint.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-release.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-dependency.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-worktree.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-digest.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-memory.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-knowledge-index.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-final-quality.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-approval.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-git.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-issue.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-cost.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-unfinished.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-architecture.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-export.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-notify.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-retrospective.js \
   /usr/local/lib/omo-webchat/omo-webchat-hook-runner.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-hooks-utils.js \
   /usr/local/lib/omo-webchat/omo-webchat-project-http.js \
 && printf '[safe]\n\tdirectory = *\n' > /etc/gitconfig \
 && if command -v podman >/dev/null; then \
      install -D -m 0644 /usr/local/share/omo-webchat/containers.conf /etc/containers/containers.conf \
      && install -m 0755 /usr/local/share/omo-webchat/podman-socket /usr/local/bin/podman-socket \
      && touch /etc/containers/nodocker; \
    fi \
 && if command -v Xvfb >/dev/null; then install -m 0755 /usr/local/share/omo-webchat/with-display /usr/local/bin/with-display; fi
VOLUME ["/var/lib/omo-webchat", "/home/omo", "/projects"]
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/omo-webchat-entrypoint"]
