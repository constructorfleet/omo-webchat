#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

mkdir -p "$tmp/home/.config/omo-webchat/tool-auth"
printf '%s\n' 'github_pat_wrapper_test_0123456789' > "$tmp/home/.config/omo-webchat/tool-auth/github.token"
cat > "$tmp/fake-gh" <<'EOF'
#!/bin/sh
printf 'GH_TOKEN=%s\n' "${GH_TOKEN:-}"
printf 'GH_PATH=%s\n' "${GH_PATH:-}"
printf 'GH_PROMPT_DISABLED=%s\n' "${GH_PROMPT_DISABLED:-}"
printf 'ARGS=%s\n' "$*"
EOF
chmod 0755 "$tmp/fake-gh"

managed=$(
	HOME="$tmp/home" \
	OMO_WEBCHAT_GH_REAL="$tmp/fake-gh" \
	sh "$root/docker/gh-wrapper.sh" pr create --draft
)
printf '%s\n' "$managed" | grep -Fx 'GH_TOKEN=github_pat_wrapper_test_0123456789'
printf '%s\n' "$managed" | grep -Fx 'GH_PATH=/usr/local/bin/gh'
printf '%s\n' "$managed" | grep -Fx 'GH_PROMPT_DISABLED=1'
printf '%s\n' "$managed" | grep -Fx 'ARGS=pr create --draft'

unmanaged=$(
	HOME="$tmp/empty-home" \
	GH_TOKEN=caller-token \
	OMO_WEBCHAT_GH_REAL="$tmp/fake-gh" \
	sh "$root/docker/gh-wrapper.sh" auth status
)
printf '%s\n' "$unmanaged" | grep -Fx 'GH_TOKEN=caller-token'
printf '%s\n' "$unmanaged" | grep -Fx 'GH_PATH='
printf '%s\n' "$unmanaged" | grep -Fx 'GH_PROMPT_DISABLED='
printf '%s\n' "$unmanaged" | grep -Fx 'ARGS=auth status'
