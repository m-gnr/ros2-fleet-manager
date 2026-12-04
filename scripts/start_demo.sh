#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"

# Prefer the project's virtualenv so an active conda/system Python on PATH
# does not shadow the host-side dependencies (requirements-c1.txt).
if [[ -n "${C5_PYTHON:-}" ]]; then
  python_bin="$C5_PYTHON"
elif [[ -x "$repo_root/.venv/bin/python" ]]; then
  python_bin="$repo_root/.venv/bin/python"
else
  python_bin="python3"
fi

if ! "$python_bin" -c "import pydantic, yaml, jsonschema" >/dev/null 2>&1; then
  echo "Demo launcher: '$python_bin' içinde host bağımlılıkları eksik (pydantic, PyYAML, jsonschema)." >&2
  echo "Kurulum: \"$python_bin\" -m pip install -r \"$repo_root/requirements-c1.txt\"" >&2
  echo "Farklı bir yorumlayıcı için C5_PYTHON=/yol/python kullanın." >&2
  exit 1
fi

exec "$python_bin" "$repo_root/scripts/start_demo.py" --workspace "$repo_root"
