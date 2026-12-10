#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

credential_dir="$tmp/home/.config/omo-webchat/tool-auth"
mkdir -p "$credential_dir"
printf '%s\n' 'api-credentials' > "$credential_dir/aws.method"
printf '%s\n' 'release' > "$credential_dir/aws.profile"
printf '%s\n' '[release]' 'aws_access_key_id = AKIAEXAMPLE' > "$credential_dir/aws.credentials"
printf '%s\n' '[profile release]' 'region = us-east-1' > "$credential_dir/aws.config"
cat > "$tmp/fake-aws" <<'EOF'
#!/bin/sh
printf 'AWS_PROFILE=%s\n' "${AWS_PROFILE:-}"
printf 'AWS_SHARED_CREDENTIALS_FILE=%s\n' "${AWS_SHARED_CREDENTIALS_FILE:-}"
printf 'AWS_CONFIG_FILE=%s\n' "${AWS_CONFIG_FILE:-}"
printf 'AWS_ACCESS_KEY_ID=%s\n' "${AWS_ACCESS_KEY_ID:-}"
printf 'AWS_DEFAULT_PROFILE=%s\n' "${AWS_DEFAULT_PROFILE:-}"
printf 'AWS_WEB_IDENTITY_TOKEN_FILE=%s\n' "${AWS_WEB_IDENTITY_TOKEN_FILE:-}"
printf 'AWS_CONTAINER_CREDENTIALS_FULL_URI=%s\n' "${AWS_CONTAINER_CREDENTIALS_FULL_URI:-}"
printf 'ARGS=%s\n' "$*"
EOF
chmod 0755 "$tmp/fake-aws"

managed=$(
	HOME="$tmp/home" \
	AWS_ACCESS_KEY_ID=caller-key \
	AWS_DEFAULT_PROFILE=caller-profile \
	OMO_WEBCHAT_AWS_REAL="$tmp/fake-aws" \
	sh "$root/docker/aws-wrapper.sh" sts get-caller-identity
)
printf '%s\n' "$managed" | grep -Fx 'AWS_PROFILE=release'
printf '%s\n' "$managed" | grep -Fx "AWS_SHARED_CREDENTIALS_FILE=$credential_dir/aws.credentials"
printf '%s\n' "$managed" | grep -Fx "AWS_CONFIG_FILE=$credential_dir/aws.config"
printf '%s\n' "$managed" | grep -Fx 'AWS_ACCESS_KEY_ID='
printf '%s\n' "$managed" | grep -Fx 'AWS_DEFAULT_PROFILE='
printf '%s\n' "$managed" | grep -Fx 'ARGS=sts get-caller-identity'

printf '%s\n' 'sso' > "$credential_dir/aws.method"
printf '%s\n' '{}' > "$credential_dir/aws.sso.json"
sso=$(
	HOME="$tmp/home" \
	AWS_ACCESS_KEY_ID=caller-key \
	AWS_SHARED_CREDENTIALS_FILE=caller-credentials \
	AWS_DEFAULT_PROFILE=caller-profile \
	AWS_WEB_IDENTITY_TOKEN_FILE=caller-web-identity \
	AWS_CONTAINER_CREDENTIALS_FULL_URI=http://127.0.0.1/credentials \
	OMO_WEBCHAT_AWS_REAL="$tmp/fake-aws" \
	sh "$root/docker/aws-wrapper.sh" sts get-caller-identity
)
printf '%s\n' "$sso" | grep -Fx 'AWS_PROFILE=release'
printf '%s\n' "$sso" | grep -Fx 'AWS_SHARED_CREDENTIALS_FILE=/dev/null'
printf '%s\n' "$sso" | grep -Fx 'AWS_ACCESS_KEY_ID='
printf '%s\n' "$sso" | grep -Fx 'AWS_DEFAULT_PROFILE='
printf '%s\n' "$sso" | grep -Fx 'AWS_WEB_IDENTITY_TOKEN_FILE='
printf '%s\n' "$sso" | grep -Fx 'AWS_CONTAINER_CREDENTIALS_FULL_URI='

printf '%s\n' 'roles-anywhere' > "$credential_dir/aws.method"
printf '%s\n' 'certificate' > "$credential_dir/aws.roles-certificate.pem"
printf '%s\n' 'private-key' > "$credential_dir/aws.roles-private-key.pem"
roles=$(
	HOME="$tmp/home" \
	AWS_ACCESS_KEY_ID=caller-key \
	AWS_SHARED_CREDENTIALS_FILE=caller-credentials \
	AWS_DEFAULT_PROFILE=caller-profile \
	AWS_WEB_IDENTITY_TOKEN_FILE=caller-web-identity \
	AWS_CONTAINER_CREDENTIALS_FULL_URI=http://127.0.0.1/credentials \
	OMO_WEBCHAT_AWS_REAL="$tmp/fake-aws" \
	sh "$root/docker/aws-wrapper.sh" sts get-caller-identity
)
printf '%s\n' "$roles" | grep -Fx 'AWS_PROFILE=release'
printf '%s\n' "$roles" | grep -Fx 'AWS_SHARED_CREDENTIALS_FILE=/dev/null'
printf '%s\n' "$roles" | grep -Fx 'AWS_ACCESS_KEY_ID='
printf '%s\n' "$roles" | grep -Fx 'AWS_DEFAULT_PROFILE='
printf '%s\n' "$roles" | grep -Fx 'AWS_WEB_IDENTITY_TOKEN_FILE='
printf '%s\n' "$roles" | grep -Fx 'AWS_CONTAINER_CREDENTIALS_FULL_URI='

unmanaged=$(
	HOME="$tmp/empty-home" \
	AWS_ACCESS_KEY_ID=caller-key \
	AWS_DEFAULT_PROFILE=caller-profile \
	AWS_WEB_IDENTITY_TOKEN_FILE=caller-web-identity \
	OMO_WEBCHAT_AWS_REAL="$tmp/fake-aws" \
	sh "$root/docker/aws-wrapper.sh" --version
)
printf '%s\n' "$unmanaged" | grep -Fx 'AWS_PROFILE='
printf '%s\n' "$unmanaged" | grep -Fx 'AWS_ACCESS_KEY_ID=caller-key'
printf '%s\n' "$unmanaged" | grep -Fx 'AWS_DEFAULT_PROFILE=caller-profile'
printf '%s\n' "$unmanaged" | grep -Fx 'AWS_WEB_IDENTITY_TOKEN_FILE=caller-web-identity'
printf '%s\n' "$unmanaged" | grep -Fx 'ARGS=--version'
