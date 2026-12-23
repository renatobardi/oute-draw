# syntax=docker/dockerfile:1
# One image, one static binary with the web app inside. Both build stages run on the
# build machine's own architecture and cross-compile, so producing the arm64 image
# for oute-server needs no emulation.
# The base images are pinned by digest: the same commit builds on the same bases, and a new
# one arrives by PR (Dependabot).

FROM --platform=$BUILDPLATFORM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
# --ignore-scripts: no dependency gets to run its install script on the build machine.
# The build needs none of them (CI installs the same way and builds and tests).
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts
COPY web/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.26-trixie@sha256:b2c8c53becd3d01a624909c470eb30447fd04bbdd6785b24dfc6ec9842f73045 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY cmd/ cmd/
COPY internal/ internal/
COPY web/embed.go web/embed.go
COPY --from=web /src/web/dist web/dist
COPY --from=web /src/web/dist-agent web/dist-agent
ARG TARGETOS TARGETARCH
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/oute-draw ./cmd/oute-draw

# No shell, no package manager, non-root: the binary is all that runs.
FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=build /out/oute-draw /oute-draw
# The licences of what the binary embeds travel with it (MIT and OFL ask for the notice).
COPY THIRD_PARTY_LICENSES /THIRD_PARTY_LICENSES
# Where the cloud icon packs come from and under which terms (the build downloads them).
COPY NOTICE /NOTICE
ENV DRAW_LISTEN=:8080
EXPOSE 8080
ENTRYPOINT ["/oute-draw"]
