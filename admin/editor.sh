#!/bin/bash
# Opens the Aii3 editor on a Mac: finds the project folder or downloads it,
# gets everyone's latest changes, starts the editor and shows it in the browser.
#
# Set up a Mac by pasting this into Terminal once:
#   bash -c "$(curl -fsSL https://aii3.org/admin/editor.sh)"
# That also adds the "Aii3 Editor" app, which the button on aii3.org/admin opens.

project=1972parzival/aii3-2.0
settings="$HOME/.config/aii3"
support="$HOME/Library/Application Support/Aii3"
command="$support/Open Aii3 Editor.command"
apps="$HOME/Applications"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[31m%s\033[0m\n\n' "$*"; exit 1; }

check_tools() {
  [ "$(uname)" = Darwin ] || stop "This works on a Mac. On other computers, run npm run admin in the project folder."
  export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
  if ! xcode-select -p >/dev/null 2>&1; then
    xcode-select --install >/dev/null 2>&1
    stop "Your Mac needs Apple's developer tools. Click Install in the window that opened. When it finishes, try again."
  fi
  if [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt 22 ]; then
    open https://nodejs.org/en/download
    stop "Your Mac needs Node.js 22 or newer. Install it from the page that opened, then try again."
  fi
}

# Prints the address of an editor that is already running.
running() {
  local port
  for port in 4195 4196 4197 4198 4199; do
    if curl -s -m 2 -H 'X-Aii3-Editor: 1' "http://127.0.0.1:$port/api/admin/session" | grep -q '"signedIn"'; then
      echo "http://127.0.0.1:$port/admin"
      return 0
    fi
  done
  return 1
}

branch() { git -C "$1" branch --show-current 2>/dev/null; }
is_project() {
  [ -d "$1/.git" ] && [ -f "$1/aii3-main/server/index.js" ] &&
    git -C "$1" remote get-url origin 2>/dev/null | grep -Eq "$project(\.git)?/?$"
}

# Sets `folder` to a copy on the main branch. A copy on another branch is being
# used for other work, so it goes in `busy` and is left alone.
folder= busy=
find_project() {
  local saved found
  saved=$(cat "$settings/folder" 2>/dev/null)
  while IFS= read -r found; do
    found=${found%/aii3-main}
    is_project "$found" || continue
    if [ "$(branch "$found")" != main ]; then
      busy=${busy:-$found}
    elif [ -z "$folder" ] || [ -d "$found/aii3-main/.data" -a ! -d "$folder/aii3-main/.data" ]; then
      folder=$found
      [ "$found" = "$saved" ] && return
    fi
  done < <(
    [ -n "$saved" ] && echo "$saved"
    find "$HOME" -maxdepth 5 \( -path "$HOME/Library" -o -path "$HOME/Pictures" -o -path "$HOME/Music" -o -path "$HOME/Movies" \
      -o -name node_modules -o -name '.?*' \) -prune -o -type d -name aii3-main -print 2>/dev/null
  )
}

download() {
  local place="$HOME/Aii3/aii3-2.0" temp="$HOME/Aii3/.download"
  if [ -n "$busy" ]; then
    say "Your copy in $busy is on the branch “$(branch "$busy")”, so the editor will use its own copy."
  fi
  [ ! -e "$place" ] || stop "$place already exists but cannot be used for editing. Move or rename it, then try again."
  say "Downloading the project to $place. This takes a few minutes the first time."
  rm -rf "$temp"
  mkdir -p "$HOME/Aii3"
  # Old versions of the photos stay on GitHub until something needs them.
  if ! get "$temp"; then
    if command -v gh >/dev/null && ! gh auth status >/dev/null 2>&1; then
      say "The project is private. Sign in to GitHub to download it."
      gh auth login -h github.com -p https -w && gh auth setup-git
      get "$temp" || stop "The project could not be downloaded. Ask Archie to give your GitHub account access, then try again."
    else
      stop "The project could not be downloaded. Check your internet connection, that you are signed in to GitHub on this Mac, and that Archie has given your account access."
    fi
  fi
  # Drafts, deleted posts, history and orders exist only on this computer.
  if [ -n "$busy" ] && [ -d "$busy/aii3-main/.data" ]; then
    mkdir -m 700 "$temp/aii3-main/.data"
    (cd "$busy/aii3-main/.data" && tar -cf - --exclude ./publish .) | tar -xf - -C "$temp/aii3-main/.data"
    echo "Copied your drafts and version history."
    if [ -n "$(git -C "$busy" status --porcelain -- aii3-main/public)" ]; then
      echo "That copy also has saved changes that were never published. They are still in it, not in the new copy."
    fi
  fi
  mv "$temp" "$place"
  folder=$place
}
get() { rm -rf "$1"; git clone --progress --filter=blob:none --branch main "https://github.com/$project.git" "$1"; }

update() {
  say "Getting the latest changes"
  if ! git -C "$folder" fetch -q origin main; then
    echo "GitHub could not be reached, so this is the version already on your Mac."
  elif ! git -C "$folder" merge -q --ff-only FETCH_HEAD 2>/dev/null; then
    echo "You have changes that are not published yet, so they were kept as they are. Publish will combine them with everyone else's."
  fi
}

# Installs and builds only when something changed since last time.
prepare() {
  local log="$support/last build.log" packages code
  cd "$folder/aii3-main" || stop "The project folder could not be opened."
  packages=$(shasum package-lock.json | cut -d ' ' -f 1)
  if [ "$(cat node_modules/.aii3 2>/dev/null)" != "$packages" ]; then
    say "Installing what the editor needs"
    npm ci --no-audit --no-fund --loglevel=error >"$log" 2>&1 || { tail -20 "$log"; stop "The installation did not finish. Check your internet connection and try again."; }
    echo "$packages" >node_modules/.aii3
  fi
  code=$(git -c core.quotepath=off ls-tree -r HEAD -- src public package-lock.json | grep -vE $'\tpublic/(blog/|brand/|(home|models|products|settings)\\.json|feed\\.xml)' | shasum | cut -d ' ' -f 1)
  if [ "$(cat build/.aii3 2>/dev/null)" != "$code" ]; then
    say "Preparing the editor"
    env -u CI PUBLIC_URL=. npm run build >"$log" 2>&1 || { tail -20 "$log"; stop "The editor could not be prepared. The messages above say why."; }
    echo "$code" >build/.aii3
  fi
}

# The button on aii3.org/admin opens this app, and the app opens this script.
add_app() {
  local app="$apps/Aii3 Editor.app" plist="$apps/Aii3 Editor.app/Contents/Info.plist" icon
  [ -f public/admin/editor.sh ] && cp public/admin/editor.sh "$command" && chmod 755 "$command"
  [ -f "$command" ] && [ ! -d "$app" ] || return 0
  mkdir -p "$apps"
  osacompile -o "$app" \
    -e 'on openEditor()' -e 'do shell script "open -a Terminal \"$HOME/Library/Application Support/Aii3/Open Aii3 Editor.command\""' -e 'end openEditor' \
    -e 'on run' -e 'openEditor()' -e 'end run' \
    -e 'on open location address' -e 'openEditor()' -e 'end open location' 2>/dev/null || return 0
  /usr/libexec/PlistBuddy -c 'Add :CFBundleIdentifier string org.aii3.editor' -c 'Add :CFBundleURLTypes array' -c 'Add :CFBundleURLTypes:0 dict' \
    -c 'Add :CFBundleURLTypes:0:CFBundleURLName string Aii3 Editor' -c 'Add :CFBundleURLTypes:0:CFBundleURLSchemes array' \
    -c 'Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string aii3-editor' "$plist"
  icon=$(mktemp -d)/applet.iconset
  mkdir "$icon"
  for size in 16 32 128 256; do
    sips -z $size $size public/logo512.png --out "$icon/icon_${size}x$size.png" >/dev/null
    sips -z $((size * 2)) $((size * 2)) public/logo512.png --out "$icon/icon_${size}x$size@2x.png" >/dev/null
  done
  iconutil -c icns "$icon" -o "$app/Contents/Resources/applet.icns"
  rm -rf "$(dirname "$icon")" "$app/Contents/Resources/Assets.car"
  /usr/libexec/PlistBuddy -c 'Delete :CFBundleIconName' "$plist" 2>/dev/null
  codesign --force -s - "$app" 2>/dev/null
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"
  say "Added “Aii3 Editor” to the Applications folder in your home folder."
  echo "From now on, open it there or with the button on aii3.org/admin."
}

start() {
  local port=4195 address
  while lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; do port=$((port + 1)); done
  # The first run prints a private setup link, so only you may read this file.
  log=$(umask 077 && mktemp)
  PORT=$port node server/index.js >"$log" 2>&1 &
  editor=$!
  trap 'kill $editor 2>/dev/null; rm -f "$log"' EXIT
  trap 'exit 0' INT TERM HUP
  until grep -q 'Aii3 editor running' "$log"; do
    kill -0 $editor 2>/dev/null || { cat "$log"; stop "The editor could not start. The messages above say why."; }
    sleep 0.3
  done
  sleep 0.2
  address=$(grep -Eo 'http://[^ ]+#setup=[a-f0-9]+' "$log" || echo "http://127.0.0.1:$port/admin")
  open "$address"
  say "The editor is open in your browser."
  echo "Keep this window open while you edit. Close it, or press Control-C, to stop the editor."
  wait $editor
  tail -5 "$log"
  stop "The editor stopped. Open it again to carry on. Everything you saved is safe."
}

main() {
  local address
  printf '\033]0;Aii3 Editor\007'
  check_tools
  if address=$(running); then
    open "$address"
    say "The editor is already running. It is open in your browser, so you can close this window."
    return
  fi
  mkdir -p "$settings" "$support"
  say "Looking for the project on this Mac"
  find_project
  if [ -n "$folder" ]; then echo "Found it in $folder"; else download; fi
  echo "$folder" >"$settings/folder"
  update
  prepare
  add_app
  start
}
main
