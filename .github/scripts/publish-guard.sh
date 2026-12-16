#!/bin/sh
# xREA publish guard (CI).
#
# Blocks internal design material and high-confidence secret patterns from the
# public repository. This runs on GitHub's servers, so it cannot be skipped
# with --no-verify or by editing a local hook.
#
# Environment set by .github/workflows/publish-guard.yml:
#   EVENT_NAME   pull_request or push
#   PR_BASE      pull request base SHA
#   PUSH_BEFORE  push before SHA
#
# The checked-out commit is the tree that would be published: the PR merge
# commit for pull_request, or the pushed commit for push.

set -eu

tab=$(printf '\t')
zero=0000000000000000000000000000000000000000

event="${EVENT_NAME:-}"
case "$event" in
  pull_request)
    base="${PR_BASE:-}"
    ;;
  push)
    base="${PUSH_BEFORE:-}"
    ;;
  *)
    echo "publish-guard: unsupported event '$event'" >&2
    exit 1
    ;;
esac

head=$(git rev-parse HEAD)

to_lower() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]'
}

is_blocked_path() {
  p=$(to_lower "$1")
  case "$p" in
    context.md|*/context.md|memory.md|*/memory.md|instructions.md|*/instructions.md) return 0 ;;
    specs|*/specs|specs/*|*/specs/*) return 0 ;;
    research|*/research|research/*|*/research/*) return 0 ;;
    internal|*/internal|internal/*|*/internal/*) return 0 ;;
    .claude|*/.claude|.claude/*|*/.claude/*) return 0 ;;
    .env*|*/.env*) return 0 ;;
    *.env|*.pem|*.key|*.p12|*.pfx|*.jks|*.keystore) return 0 ;;
    id_rsa*|*/id_rsa*|id_ed25519*|*/id_ed25519*|id_ecdsa*|*/id_ecdsa*) return 0 ;;
  esac
  case "$p" in
    *.md|*.txt|*.rst|*.pdf|*.html|*.docx)
      case "$p" in
        *findings*|*signature*|*bypass*|*internal*) return 0 ;;
      esac
      ;;
  esac
  return 1
}

secret_label() {
  spec=$1
  git show "$spec" 2>/dev/null | grep -Iq . || return 0
  content=$(git show "$spec" 2>/dev/null) || return 0

  if printf '%s' "$content" | grep -Eq -- '-----BEGIN ([A-Z0-9 ]+ )?PRIVATE KEY-----'; then
    echo "private key block"; return 1
  fi
  if printf '%s' "$content" | grep -Eq 'AKIA[0-9A-Z]{16}'; then
    echo "AWS access key"; return 1
  fi
  if printf '%s' "$content" | grep -Eq '(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,})'; then
    echo "GitHub token"; return 1
  fi
  if printf '%s' "$content" | grep -Eq '(sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,})'; then
    echo "API key"; return 1
  fi
  if printf '%s' "$content" | grep -Eq 'AIza[0-9A-Za-z_-]{35}'; then
    echo "Google API key"; return 1
  fi
  if printf '%s' "$content" | grep -Eq 'xox[baprs]-[A-Za-z0-9-]{10,}'; then
    echo "Slack token"; return 1
  fi
  if printf '%s' "$content" | grep -Eq '(sk|pk|rk)_live_[A-Za-z0-9]{10,}'; then
    echo "Stripe live key"; return 1
  fi
  if printf '%s' "$content" | grep -Eq 'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'; then
    echo "JWT"; return 1
  fi
  if printf '%s' "$content" | grep -Eqi '[a-z][a-z0-9+.-]*://[^[:space:]/:@]+:[^[:space:]/@]+@'; then
    echo "credentials in URL"; return 1
  fi
  if printf '%s' "$content" | grep -Eqi '(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqp)://'; then
    echo "database URL"; return 1
  fi
  return 0
}

commits=$(mktemp)
changes=$(mktemp)
tree=$(mktemp)
trap 'rm -f "$commits" "$changes" "$tree"' EXIT

if [ -z "$base" ] || [ "$base" = "$zero" ]; then
  range="$head"
else
  range="$base..$head"
fi

# Every non-merge commit in the range, so a file added and later deleted is
# still inspected at the commit that introduced it.
git rev-list --no-merges "$range" > "$commits"
while IFS= read -r commit; do
  git diff-tree --root --no-commit-id --name-status -r --no-renames "$commit" |
    while IFS="$tab" read -r status path; do
      [ -n "${path:-}" ] || continue
      printf '%s\t%s\t%s\n' "$commit" "$status" "$path"
    done
done < "$commits" > "$changes"

# The final published tree, including files that predate the commit range.
git ls-tree -r --name-only "$head" > "$tree"

bad_paths=""
bad_secrets=""

while IFS="$tab" read -r commit status path; do
  [ -n "${path:-}" ] || continue
  case "$status" in
    D*) continue ;;
  esac
  if is_blocked_path "$path"; then
    bad_paths="$bad_paths$path\n"
  fi
  if label=$(secret_label "$commit:$path"); then
    :
  else
    bad_secrets="$bad_secrets$path ($label)\n"
  fi
done < "$changes"

while IFS= read -r path; do
  [ -n "$path" ] || continue
  if is_blocked_path "$path"; then
    bad_paths="$bad_paths$path\n"
  fi
  if label=$(secret_label "$head:$path"); then
    :
  else
    bad_secrets="$bad_secrets$path ($label)\n"
  fi
done < "$tree"

if [ -n "$bad_paths" ] || [ -n "$bad_secrets" ]; then
  printf '\nPUBLISH BLOCKED by the xREA publish guard.\n\n'
  if [ -n "$bad_paths" ]; then
    printf 'Blocked path(s):\n'
    printf '%b' "$bad_paths" | sort -u | sed 's/^/  - /'
    printf '\n'
  fi
  if [ -n "$bad_secrets" ]; then
    printf 'Potential secret(s):\n'
    printf '%b' "$bad_secrets" | sort -u | sed 's/^/  - /'
    printf '\n'
  fi
  printf 'This repository is public. Internal design material and secrets are not allowed.\n'
  printf 'Move internal files to the private repository and remove secrets from the branch.\n\n'
  exit 1
fi

echo "publish-guard: clean (commit $head)"
exit 0
