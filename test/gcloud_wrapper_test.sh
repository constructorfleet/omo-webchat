#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

credential_dir="$tmp/home/.config/omo-webchat/tool-auth"
mkdir -p "$credential_dir"
printf '%s\n' 'service-account' > "$credential_dir/gcloud.method"
printf '%s\n' 'managed-project' > "$credential_dir/gcloud.project"
printf '%s\n' '{}' > "$credential_dir/gcloud.service-account.json"
cat > "$tmp/fake-gcloud" <<'EOF'
#!/bin/sh
printf 'CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=%s\n' "${CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE:-}"
printf 'CLOUDSDK_AUTH_ACCESS_TOKEN=%s\n' "${CLOUDSDK_AUTH_ACCESS_TOKEN:-}"
printf 'CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT=%s\n' "${CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT:-}"
printf 'CLOUDSDK_CONFIG=%s\n' "${CLOUDSDK_CONFIG:-}"
printf 'GOOGLE_APPLICATION_CREDENTIALS=%s\n' "${GOOGLE_APPLICATION_CREDENTIALS:-}"
printf 'CLOUDSDK_CORE_PROJECT=%s\n' "${CLOUDSDK_CORE_PROJECT:-}"
printf 'CLOUDSDK_CORE_ACCOUNT=%s\n' "${CLOUDSDK_CORE_ACCOUNT:-}"
printf 'GOOGLE_CLOUD_PROJECT=%s\n' "${GOOGLE_CLOUD_PROJECT:-}"
printf 'ARGS=%s\n' "$*"
EOF
chmod 0755 "$tmp/fake-gcloud"

managed=$(
	HOME="$tmp/home" \
	GOOGLE_APPLICATION_CREDENTIALS=caller-file \
	CLOUDSDK_CORE_PROJECT=caller-project \
	CLOUDSDK_AUTH_ACCESS_TOKEN=caller-token \
	CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT=other@example.com \
	CLOUDSDK_CONFIG=caller-config \
	OMO_WEBCHAT_GCLOUD_REAL="$tmp/fake-gcloud" \
	sh "$root/docker/gcloud-wrapper.sh" projects describe managed-project
)
printf '%s\n' "$managed" | grep -Fx "CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credential_dir/gcloud.service-account.json"
printf '%s\n' "$managed" | grep -Fx 'CLOUDSDK_AUTH_ACCESS_TOKEN='
printf '%s\n' "$managed" | grep -Fx 'CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT='
printf '%s\n' "$managed" | grep -Fx "CLOUDSDK_CONFIG=$tmp/home/.config/gcloud"
printf '%s\n' "$managed" | grep -Fx "GOOGLE_APPLICATION_CREDENTIALS=$credential_dir/gcloud.service-account.json"
printf '%s\n' "$managed" | grep -Fx 'CLOUDSDK_CORE_PROJECT=managed-project'
printf '%s\n' "$managed" | grep -Fx 'GOOGLE_CLOUD_PROJECT=managed-project'
printf '%s\n' "$managed" | grep -Fx 'ARGS=projects describe managed-project'

printf '%s\n' 'oauth' > "$credential_dir/gcloud.method"
printf '%s\n' 'alice@example.com' > "$credential_dir/gcloud.identity"
native=$(
	HOME="$tmp/home" \
	GOOGLE_APPLICATION_CREDENTIALS=caller-file \
	CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=caller-credential \
	CLOUDSDK_AUTH_ACCESS_TOKEN=caller-token \
	CLOUDSDK_CORE_ACCOUNT=other@example.com \
	OMO_WEBCHAT_GCLOUD_REAL="$tmp/fake-gcloud" \
	sh "$root/docker/gcloud-wrapper.sh" auth list
)
printf '%s\n' "$native" | grep -Fx 'CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE='
printf '%s\n' "$native" | grep -Fx 'CLOUDSDK_AUTH_ACCESS_TOKEN='
printf '%s\n' "$native" | grep -Fx 'GOOGLE_APPLICATION_CREDENTIALS='
printf '%s\n' "$native" | grep -Fx 'CLOUDSDK_CORE_ACCOUNT=alice@example.com'
printf '%s\n' "$native" | grep -Fx 'ARGS=auth list'

unmanaged=$(
	HOME="$tmp/empty-home" \
	GOOGLE_APPLICATION_CREDENTIALS=caller-file \
	CLOUDSDK_CORE_PROJECT=caller-project \
	OMO_WEBCHAT_GCLOUD_REAL="$tmp/fake-gcloud" \
	sh "$root/docker/gcloud-wrapper.sh" --version
)
printf '%s\n' "$unmanaged" | grep -Fx 'GOOGLE_APPLICATION_CREDENTIALS=caller-file'
printf '%s\n' "$unmanaged" | grep -Fx 'CLOUDSDK_CORE_PROJECT=caller-project'
printf '%s\n' "$unmanaged" | grep -Fx 'ARGS=--version'
