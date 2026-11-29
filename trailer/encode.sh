#!/usr/bin/env bash
# Mux the captured video and soundtrack into the final trailer.
#   trailer/out/video.mp4 (streamed by the capture server)  +  trailer/out/score.wav  ->  trailer/out/brewtal-trailer.mp4
# Loudness is normalised in two passes to -14 LUFS (streaming level), true peak -1.5 dB.
set -euo pipefail
cd "$(dirname "$0")/out"

# pass 1: measure
stats=$(ffmpeg -hide_banner -nostats -i score.wav -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
get() { node -e "const s=JSON.parse(process.argv[1]); process.stdout.write(s['$1'])" "$stats"; }
ln="loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):offset=$(get target_offset):linear=true"

# pass 2: encode
ffmpeg -hide_banner -y -i video.mp4 -i score.wav -map 0:v -map 1:a \
  -af "$ln,aresample=48000" \
  -c:v copy -movflags +faststart \
  -c:a aac -b:a 256k -shortest brewtal-trailer.mp4
# a smaller copy for uploads (the film grain makes the master big)
ffmpeg -hide_banner -v error -y -i brewtal-trailer.mp4 -c:v libx264 -preset slow -crf 22 -tune film -pix_fmt yuv420p -movflags +faststart -c:a copy brewtal-trailer-web.mp4
echo "wrote $(pwd)/brewtal-trailer.mp4 and brewtal-trailer-web.mp4"
