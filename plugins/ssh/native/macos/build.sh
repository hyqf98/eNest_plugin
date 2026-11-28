set -eu
cd "$(dirname "$0")/../.."
mkdir -p helper-cache/darwin
xcrun clang -std=c11 -D_DARWIN_C_SOURCE -Wall -Wextra -Werror -O2 -arch arm64 -arch x86_64 -mmacosx-version-min=11 native/macos/terminal.c -o helper-cache/darwin/local-pty
codesign -s - --force helper-cache/darwin/local-pty
