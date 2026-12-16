.DEFAULT_GOAL := default
BINARY := omo-webchat
PKG := ./cmd/server
OMO_SCHEMA_URL := https://raw.githubusercontent.com/code-yeongyu/oh-my-openagent/dev/assets/omo.schema.json

.PHONY: default build frontend clean run test-qa omo-schema sealed-release

# Explicit, immutable input; never choose a global npm engine or a dist-tag.
sealed-release:
	test -n "$(ENGINE_DIR)" && test -n "$(RELEASE_OUTPUT)"
	node scripts/build-release.mjs --target "$$(node -p 'process.platform+"-"+process.arch')" --engine-dir "$(ENGINE_DIR)" --output "$(RELEASE_OUTPUT)"

default: build

frontend:
	cd frontend && npm ci --no-audit --no-fund && npm run build

build: frontend
	test -n "$(ENGINE_RELEASE)"
	@set -eu; stage=$$(mktemp -d); trap 'rm -rf "$$stage"' EXIT; \
	node scripts/select-release-engine.mjs --artifacts "$(ENGINE_RELEASE)" --target "$$(node -p 'process.platform+"-"+process.arch')" --output "$$stage/runtime"; \
	go build -overlay="$$stage/runtime/overlay.json" -trimpath -ldflags="-s -w" -o bin/$(BINARY) $(PKG)

run: build
	test -n "$(CHAT_PI_BINARY)"
	CHAT_PI_BINARY="$(CHAT_PI_BINARY)" ./bin/$(BINARY) --password dev123

clean:
	rm -rf bin frontend/dist/assets frontend/dist/index.html

test-qa:
	bun test --isolate test/qa

# Refreshes the vendored omo.jsonc schema the config editor validates against.
omo-schema:
	curl -fsSL $(OMO_SCHEMA_URL) | gzip -9n > internal/omoconfig/omo.schema.json.gz
