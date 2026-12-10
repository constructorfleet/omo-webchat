BINARY := omo-webchat
PKG := ./cmd/server
OMO_SCHEMA_URL := https://raw.githubusercontent.com/code-yeongyu/oh-my-openagent/dev/assets/omo.schema.json

.PHONY: default build frontend clean run test-qa omo-schema

default: build

frontend:
	cd frontend && npm ci --no-audit --no-fund && npm run build

build: frontend
	go build -trimpath -ldflags="-s -w" -o bin/$(BINARY) $(PKG)

run: build
	./bin/$(BINARY) --password dev123

clean:
	rm -rf bin frontend/dist/assets frontend/dist/index.html

test-qa:
	bun test --isolate test/qa

# Refreshes the vendored omo.jsonc schema the config editor validates against.
omo-schema:
	curl -fsSL $(OMO_SCHEMA_URL) | gzip -9n > internal/omoconfig/omo.schema.json.gz
