#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

mkdir -p "$tmp/home/.config/omo-webchat/tool-auth"
printf '%s\n' 'gitlab.example.com' > "$tmp/home/.config/omo-webchat/tool-auth/glab.host"
printf '%s\n' 'glpat-wrapper-test-0123456789' > "$tmp/home/.config/omo-webchat/tool-auth/glab.token"
cat > "$tmp/fake-glab" <<'EOF'
#!/bin/sh
printf 'GITLAB_HOST=%s\n' "${GITLAB_HOST:-}"
printf 'GITLAB_TOKEN=%s\n' "${GITLAB_TOKEN:-}"
printf 'GLAB_CHECK_UPDATE=%s\n' "${GLAB_CHECK_UPDATE:-}"
printf 'ARGS=%s\n' "$*"
EOF
chmod 0755 "$tmp/fake-glab"

managed=$(
	HOME="$tmp/home" \
	OMO_WEBCHAT_GLAB_REAL="$tmp/fake-glab" \
	sh "$root/docker/glab-wrapper.sh" mr create --draft
)
printf '%s\n' "$managed" | grep -Fx 'GITLAB_HOST=gitlab.example.com'
printf '%s\n' "$managed" | grep -Fx 'GITLAB_TOKEN=glpat-wrapper-test-0123456789'
printf '%s\n' "$managed" | grep -Fx 'GLAB_CHECK_UPDATE=false'
printf '%s\n' "$managed" | grep -Fx 'ARGS=mr create --draft'

unmanaged=$(
	HOME="$tmp/empty-home" \
	GITLAB_TOKEN=caller-token \
	OMO_WEBCHAT_GLAB_REAL="$tmp/fake-glab" \
	sh "$root/docker/glab-wrapper.sh" auth status
)
printf '%s\n' "$unmanaged" | grep -Fx 'GITLAB_HOST='
printf '%s\n' "$unmanaged" | grep -Fx 'GITLAB_TOKEN=caller-token'
printf '%s\n' "$unmanaged" | grep -Fx 'GLAB_CHECK_UPDATE='
printf '%s\n' "$unmanaged" | grep -Fx 'ARGS=auth status'
