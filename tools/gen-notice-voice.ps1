param(
  [string]$ApiKey = $env:MIMO_API_KEY,
  [string]$Voice = "冰糖",
  [switch]$KeepSource
)

$ErrorActionPreference = "Stop"
if (-not $ApiKey) {
  throw "缺少 API Key：请设置环境变量 MIMO_API_KEY，或传入 -ApiKey。"
}
$ffmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue).Source
if (-not $ffmpeg) {
  throw "找不到 ffmpeg，请先安装并加入 PATH。"
}

$root = Split-Path $PSScriptRoot -Parent
$outDir = Join-Path $root "assets\voice"
$tmpDir = Join-Path $env:TEMP ("mimo-voice-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $outDir, $tmpDir | Out-Null

$items = @(
  @{ file = "prev.mp3";  text = "上一篇" },
  @{ file = "next.mp3";  text = "下一篇" },
  @{ file = "first.mp3"; text = "第一篇" },
  @{ file = "last.mp3";  text = "最后一篇" }
)

foreach ($it in $items) {
  Write-Host ("合成 {0} -> {1}" -f $it.text, $it.file)
  $payload = @{
    model    = "mimo-v2.5-tts"
    messages = @(
      @{ role = "user"; content = "干净利落的播报语气，语速稍快，不要拖音。" },
      @{ role = "assistant"; content = $it.text }
    )
    audio    = @{ format = "mp3"; voice = $Voice }
  } | ConvertTo-Json -Depth 8 -Compress
  $body = [Text.Encoding]::UTF8.GetBytes($payload)
  $resp = Invoke-RestMethod -Method Post `
    -Uri "https://api.xiaomimimo.com/v1/chat/completions" `
    -Headers @{ Authorization = "Bearer $ApiKey" } `
    -ContentType "application/json; charset=utf-8" `
    -Body $body
  if (-not $resp.choices -or -not $resp.choices[0].message.audio.data) {
    throw ("接口没有返回音频：{0}" -f $it.file)
  }
  $raw = Join-Path $tmpDir ($it.file + ".src.mp3")
  [IO.File]::WriteAllBytes($raw, [Convert]::FromBase64String($resp.choices[0].message.audio.data))

  $out = Join-Path $outDir $it.file
  & $ffmpeg -y -loglevel error -i $raw -ac 1 -ar 24000 -codec:a libmp3lame -b:a 24k $out
  if ($LASTEXITCODE -ne 0) { throw ("ffmpeg 转码失败：{0}" -f $it.file) }
  Write-Host ("  完成 {0}，{1} 字节" -f $it.file, (Get-Item $out).Length)
  if (-not $KeepSource) { Remove-Item $raw -Force }
}

Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host ("全部完成：{0}" -f $outDir)
