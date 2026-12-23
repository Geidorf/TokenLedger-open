#!/usr/bin/env bash
# 把未签名安装包挂到已有的 pre-release 上；三个 unsigned-* 工作流共用。
# 正式发行版一律拒绝；release 不存在时不创建，产物只留在本次运行里。
#
# 用法：GITHUB_REPOSITORY=<owner/repo> scripts/upload-unsigned-assets.sh <tag> <文件...>
set -euo pipefail

TAG="${1:?usage: $0 <release tag> <file...>}"
shift
[ "$#" -gt 0 ] || { echo "no files to upload" >&2; exit 1; }
for file in "$@"; do
  [ -s "$file" ] || { echo "missing or empty asset: $file" >&2; exit 1; }
done

if ! gh release view "$TAG" --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1; then
  echo "release $TAG does not exist; artifacts stay in this run only" >&2
  exit 0
fi
IS_PRERELEASE="$(gh release view "$TAG" --repo "$GITHUB_REPOSITORY" --json isPrerelease --jq .isPrerelease)"
if [ "$IS_PRERELEASE" != "true" ]; then
  echo "release $TAG is not a pre-release; refusing to attach unsigned assets" >&2
  exit 1
fi
gh release upload "$TAG" --repo "$GITHUB_REPOSITORY" "$@" --clobber
echo "uploaded to existing release $TAG"
