#!/bin/sh
# Regenerate icon.png (1024px), icon.icns (macOS) and icon.ico (Windows) from
# icon.svg / icon-small.svg. Needs rsvg-convert (brew install librsvg), macOS
# iconutil and Node 24. The outputs are committed, so Windows builds need none of this.
set -eu
cd "$(dirname "$0")"

set_dir=$(mktemp -d)/icon.iconset
mkdir -p "$set_dir"

render() { rsvg-convert -w "$2" -h "$2" "$1" -o "$set_dir/$3"; }

render icon-small.svg 16 icon_16x16.png
render icon-small.svg 32 icon_16x16@2x.png
render icon-small.svg 32 icon_32x32.png
render icon.svg 64 icon_32x32@2x.png
render icon.svg 128 icon_128x128.png
render icon.svg 256 icon_128x128@2x.png
render icon.svg 256 icon_256x256.png
render icon.svg 512 icon_256x256@2x.png
render icon.svg 512 icon_512x512.png
render icon.svg 1024 icon_512x512@2x.png

iconutil -c icns "$set_dir" -o icon.icns
cp "$set_dir/icon_512x512@2x.png" icon.png

ico_dir=$(dirname "$set_dir")/ico
mkdir -p "$ico_dir"
for size in 16 24 32; do rsvg-convert -w $size -h $size icon-small.svg -o "$ico_dir/$size.png"; done
for size in 48 64 128 256; do rsvg-convert -w $size -h $size icon.svg -o "$ico_dir/$size.png"; done
node png-to-ico.mts icon.ico "$ico_dir/16.png" "$ico_dir/24.png" "$ico_dir/32.png" \
  "$ico_dir/48.png" "$ico_dir/64.png" "$ico_dir/128.png" "$ico_dir/256.png"
rm -rf "$(dirname "$set_dir")"
echo "Wrote $(pwd)/icon.icns, icon.ico and icon.png"
