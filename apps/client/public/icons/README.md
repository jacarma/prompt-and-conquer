# Icons

`icon.svg` (with its own rounded corners) and `maskable.svg` (more margin, full bleed: Android crops it to its own shape) are the sources; `badge.svg` is the notification's status-bar icon (white on transparent: Android uses only its shape). To render the PNGs again:

```sh
for s in 192 512; do rsvg-convert -w $s -h $s icon.svg -o icon-$s.png; done
rsvg-convert -w 512 -h 512 maskable.svg -o maskable-512.png
rsvg-convert -w 180 -h 180 maskable.svg -o apple-touch-icon.png
rsvg-convert -w 96 -h 96 badge.svg -o badge-96.png
```
