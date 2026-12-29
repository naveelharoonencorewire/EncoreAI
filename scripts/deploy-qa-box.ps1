<#
.SYNOPSIS
Builds one commit of Nudge on this machine, carries the image to the QA box and swaps the running container, rolling back if the new one doesn't come up.

.DESCRIPTION
Runs from Windows PowerShell 5.1 or PowerShell 7, inside a clone of the repository.

Needs Docker Desktop running, PuTTY installed (plink.exe and pscp.exe), the box's .ppk key, and the VPN up.

Steps, in order. Nothing on the box changes before step 6, and a failure at any step stops the run:
 1. checks the tools, the key and the commit, then reads the box: Docker, the container, the env file, the log folder, free disk and what it runs now
 2. exports the commit with LF line endings (a CRLF index.html makes the browser refuse the page's theme script)
 3. builds the image stamped with the commit, and checks the built index.html has no carriage returns
 4. saves and gzips the image, about 100 MB, and takes its SHA-256
 5. copies it to the box (about five minutes over the VPN) and checks the checksum there
 6. waits for 10 quiet minutes (no question asked of the container), loads the image and recreates the container with the same env file, log folder, memory cap and restart policy
 7. checks /api/health names the new commit and /api/ready answers 200; if either fails it puts the previous image back and stops
 8. checks the log mount, the error count and that no other container on the box changed, then removes the copied file and older images of this script's own builds, keeping the running one and the one before it

-NoSwap stops after step 5 and deletes the copied file, so the whole path can be proved without touching the running container.

.EXAMPLE
.\scripts\deploy-qa-box.ps1 -Ref master -User ddavies -Key C:\keys\qa.ppk

.EXAMPLE
.\scripts\deploy-qa-box.ps1 -Ref 1a2b3c4 -User ddavies -Key C:\keys\qa.ppk -NoSwap
#>
[CmdletBinding()]
param(
  [string]$Ref = 'HEAD',
  [Parameter(Mandatory = $true)][string]$User,
  [Parameter(Mandatory = $true)][string]$Key,
  [string]$Server = '10.50.2.84',
  [string]$HostKey = '',
  [string]$RemoteDir = '',
  [string]$Container = 'nudge',
  [int]$Port = 4000,
  [string]$PublicUrl = 'https://nudge-qa.idea4industry.com',
  [string]$RepoPath = (Get-Location).Path,
  [string]$WorkDir = (Join-Path $env:TEMP 'nudge-deploy'),
  [switch]$NoSwap,
  [switch]$SkipIdleCheck,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

function Write-Step([string]$text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Stop-Deploy([string]$text) { Write-Host "STOPPED: $text" -ForegroundColor Red; exit 1 }

# native tools report failure only through the exit code, so every call goes through here
function Invoke-Native([string]$what, [scriptblock]$call) {
  & $call | Out-Host
  if ($LASTEXITCODE -ne 0) { Stop-Deploy "$what failed with exit code $LASTEXITCODE" }
}

# bash on the box rejects carriage returns and a byte order mark, so remote scripts are written LF with no BOM
function Write-LfFile([string]$path, [string]$text) {
  [IO.File]::WriteAllText($path, $text.Replace("`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))
}

function Find-Tool([string]$name) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $putty = Join-Path ${env:ProgramFiles} "PuTTY\$name"
  if (Test-Path $putty) { return $putty }
  Stop-Deploy "$name not found; install PuTTY or put it on PATH"
}

if (-not $RemoteDir) { $RemoteDir = "/home/$User" }
$envFile = "$RemoteDir/nudge.env"
$logsDir = "$RemoteDir/nudge-logs"
$target = "$User@$Server"

New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
$stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
$logFile = Join-Path $WorkDir "deploy-$stamp.log"
Start-Transcript -Path $logFile | Out-Null

try {
  Write-Step '1. tools, key, commit and the box as it is now'
  $plink = Find-Tool 'plink.exe'
  $pscp = Find-Tool 'pscp.exe'
  if (-not (Test-Path $Key)) { Stop-Deploy "key file not found: $Key" }
  $Key = (Resolve-Path $Key).Path
  Invoke-Native 'docker' { docker version --format 'Docker server {{.Server.Version}}' }

  $sha = (git -C $RepoPath rev-parse --short=8 "$Ref^{commit}")
  if ($LASTEXITCODE -ne 0 -or -not $sha) { Stop-Deploy "$Ref is not a commit in $RepoPath" }
  $sha = $sha.Trim()
  $subject = (git -C $RepoPath log -1 --format=%s $sha)
  Write-Host "commit $sha  $subject"

  $sshArgs = @('-batch', '-i', $Key)
  if ($HostKey) { $sshArgs += @('-hostkey', $HostKey) }

  $preflight = @'
set -u
echo "user $(id -un), docker $(docker version --format '{{.Server.Version}}')"
[ -r "__ENV__" ] || { echo "MISSING env file __ENV__"; exit 1; }
[ -d "__LOGS__" ] || { echo "MISSING log folder __LOGS__"; exit 1; }
[ "$(docker inspect -f '{{.State.Running}}' __CONTAINER__ 2>/dev/null)" = "true" ] || { echo "container __CONTAINER__ is not running, look at it before deploying"; exit 1; }
echo "running image $(docker inspect -f '{{.Config.Image}}' __CONTAINER__)"
echo "health $(curl -s --max-time 10 localhost:__PORT__/api/health)"
FREE=$(df -Pk __DIR__ | awk 'NR==2 {print $4}')
echo "free disk $((FREE / 1024 / 1024)) GB"
[ "$FREE" -gt 3000000 ] || { echo "LESS THAN 3 GB FREE, clear space first"; exit 1; }
'@
  $preflight = $preflight.Replace('__ENV__', $envFile).Replace('__LOGS__', $logsDir).Replace('__CONTAINER__', $Container).Replace('__PORT__', "$Port").Replace('__DIR__', $RemoteDir)
  $preflightFile = Join-Path $WorkDir "preflight-$stamp.sh"
  Write-LfFile $preflightFile $preflight
  $before = & $plink @sshArgs $target -m $preflightFile
  $before | ForEach-Object { Write-Host $_ }
  if ($LASTEXITCODE -ne 0) { Stop-Deploy 'the box is not ready (is the VPN up, and is the host key known to PuTTY?)' }
  if ((($before | Out-String) -match "`"commit`":`"$($sha.Substring(0, 7))") -and -not $Force) { Stop-Deploy "the box already runs $sha; pass -Force to deploy it again" }

  Write-Step '2. export the commit with LF line endings'
  $src = Join-Path $WorkDir "src-$sha"
  if (Test-Path $src) { Remove-Item -Recurse -Force $src }
  New-Item -ItemType Directory -Path $src | Out-Null
  $srcTar = Join-Path $WorkDir "src-$sha.tar"
  Invoke-Native 'git archive' { git -C $RepoPath -c core.autocrlf=false -c core.eol=lf archive --format=tar -o $srcTar $sha }
  $tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path $tarExe)) { $tarExe = 'tar' }
  Invoke-Native 'tar' { & $tarExe -xf $srcTar -C $src }
  Remove-Item -Force $srcTar
  $index = Join-Path $src 'packages\web\index.html'
  if (-not (Test-Path $index)) { Stop-Deploy 'packages/web/index.html is missing from the export' }
  if ([IO.File]::ReadAllText($index).Contains("`r")) { Stop-Deploy 'the export has CRLF line endings' }

  Write-Step "3. build nudge:$sha"
  $built = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  Invoke-Native 'docker build' { docker build --pull --progress=plain --build-arg "NUDGE_COMMIT=$sha" --build-arg "NUDGE_BUILT_AT=$built" -t "nudge:$sha" $src }
  $probe = "nudge-deploy-probe-$sha"
  if (docker ps -aq --filter "name=^$probe$") { docker rm -f $probe | Out-Null }
  Invoke-Native 'docker create' { docker create --name $probe "nudge:$sha" | Out-Null }
  $builtIndex = Join-Path $WorkDir "index-$sha.html"
  Invoke-Native 'docker cp' { docker cp "${probe}:/app/public/index.html" $builtIndex }
  docker rm -f $probe | Out-Null
  if ([IO.File]::ReadAllText($builtIndex).Contains("`r")) { Stop-Deploy 'the built index.html has carriage returns, so the browser would refuse its theme script' }
  Remove-Item -Force $builtIndex
  Remove-Item -Recurse -Force $src
  Write-Host "built $built, index.html is LF"

  Write-Step '4. save and compress the image'
  $imageTar = Join-Path $WorkDir "nudge-$sha.tar"
  $gz = Join-Path $WorkDir "nudge-$sha.tar.gz"
  Invoke-Native 'docker save' { docker save -o $imageTar "nudge:$sha" }
  $in = [IO.File]::OpenRead($imageTar)
  $out = [IO.File]::Create($gz)
  $zip = New-Object IO.Compression.GZipStream($out, [IO.Compression.CompressionLevel]::Fastest)
  try { $in.CopyTo($zip) } finally { $zip.Dispose(); $out.Dispose(); $in.Dispose() }
  Remove-Item -Force $imageTar
  $hash = (Get-FileHash $gz -Algorithm SHA256).Hash.ToLower()
  Write-Host ("{0:N1} MB, sha256 {1}" -f ((Get-Item $gz).Length / 1MB), $hash)

  Write-Step '5. copy it to the box'
  # quiet, since its progress line would otherwise land in the log hundreds of times
  Write-Host 'copying, about five minutes over the VPN'
  $copyStart = Get-Date
  Invoke-Native 'pscp' { & $pscp -q @sshArgs $gz "${target}:$RemoteDir/" }
  Write-Host ("copied in {0:N0} s" -f ((Get-Date) - $copyStart).TotalSeconds)

  $deploy = @'
set -u
cd "__DIR__"
FILE="nudge-__SHA__.tar.gz"
echo "-- checksum on the box"
GOT=$(sha256sum "$FILE" | cut -d' ' -f1)
if [ "$GOT" != "__HASH__" ]; then echo "CHECKSUM MISMATCH ($GOT), nothing changed"; rm -f "$FILE"; exit 1; fi
echo "matches"
if [ "__NOSWAP__" = "1" ]; then rm -f "$FILE"; echo "-NoSwap: copied file removed, the running container is untouched"; exit 0; fi

echo "-- questions in the last 10 minutes, must be 0"
if [ "__SKIPIDLE__" = "1" ]; then
  echo "skipped with -SkipIdleCheck"
else
  TRIES=0
  while :; do
    N=$(docker logs --since 10m __CONTAINER__ 2>&1 | grep -c "\[pipeline\]" || true)
    [ "$N" = "0" ] && break
    TRIES=$((TRIES + 1))
    if [ "$TRIES" -gt 15 ]; then echo "STILL IN USE after 30 minutes ($N questions in the last 10), nothing changed"; exit 1; fi
    echo "$N questions in the last 10 minutes, waiting 2 minutes"
    sleep 120
  done
  echo "quiet"
fi

PREV=$(docker inspect -f '{{.Config.Image}}' __CONTAINER__)
echo "-- previous image $PREV"
OTHERS=$(docker ps -a --format '{{.Names}}' | grep -vx "__CONTAINER__" | xargs)
[ -n "$OTHERS" ] && docker inspect $OTHERS --format '{{.Name}} {{.Id}} {{.State.StartedAt}}' > /tmp/nudge-others-before.txt

echo "-- loading"
gunzip -c "$FILE" | docker load || { echo "LOAD FAILED, nothing changed"; exit 1; }

start_container() {
  docker rm -f __CONTAINER__ >/dev/null 2>&1
  docker run -d --name __CONTAINER__ --env-file "__ENV__" \
    -p 127.0.0.1:__PORT__:4000 -v "__LOGS__:/app/logs" \
    --memory=2g --memory-swap=2g --restart unless-stopped "$1" >/dev/null
}

came_up() {
  for i in $(seq 1 20); do
    if curl -s --max-time 5 localhost:__PORT__/api/health | grep -q "\"commit\":\"$1\""; then
      R=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 localhost:__PORT__/api/ready)
      [ "$R" = "200" ] && return 0
    fi
    sleep 3
  done
  return 1
}

echo "-- swapping to nudge:__SHA__"
start_container "nudge:__SHA__"
if came_up "__SHA__"; then
  echo "health names __SHA__ and ready answers 200"
else
  echo "NEW CONTAINER DID NOT COME UP, its health and last log lines:"
  curl -s --max-time 5 localhost:__PORT__/api/health; echo
  docker logs --tail 15 __CONTAINER__ 2>&1
  echo "-- rolling back to $PREV"
  start_container "$PREV"
  sleep 15
  curl -s localhost:__PORT__/api/health; echo
  echo "the copied file is left in __DIR__ for a retry"
  exit 1
fi

curl -s localhost:__PORT__/api/health; echo
echo "-- log mount (empty means transcripts are being lost)"
docker inspect __CONTAINER__ --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}'
echo "-- transcript write failures: $(docker logs __CONTAINER__ 2>&1 | grep -c 'transcript log failed' || true)"
echo "-- ERROR lines: $(docker logs __CONTAINER__ 2>&1 | grep -c 'ERROR' || true)"
echo "-- refused to start on offline doubles: $(docker logs __CONTAINER__ 2>&1 | grep -c 'REFUSING TO START' || true)"
echo "-- memory and restart policy: $(docker inspect __CONTAINER__ --format '{{.HostConfig.Memory}} {{.HostConfig.RestartPolicy.Name}}')"
if [ -n "$OTHERS" ]; then
  docker inspect $OTHERS --format '{{.Name}} {{.Id}} {{.State.StartedAt}}' > /tmp/nudge-others-after.txt
  if diff /tmp/nudge-others-before.txt /tmp/nudge-others-after.txt >/dev/null; then echo "-- other containers unchanged"; else echo "-- OTHER CONTAINERS CHANGED:"; diff /tmp/nudge-others-before.txt /tmp/nudge-others-after.txt; fi
fi

echo "-- tidying: copied file, and this script's older builds (8 character tags) beyond the running one and $PREV"
rm -f "$FILE"
for TAG in $(docker images nudge --format '{{.Tag}}' | grep -xE '[0-9a-f]{7,8}'); do
  [ "nudge:$TAG" = "nudge:__SHA__" ] && continue
  [ "nudge:$TAG" = "$PREV" ] && continue
  [ -n "$(docker ps -aq --filter ancestor=nudge:$TAG)" ] && continue
  docker rmi "nudge:$TAG" >/dev/null && echo "removed nudge:$TAG"
done
echo "-- disk: $(df -h __DIR__ | awk 'NR==2 {print $5" used, "$4" free"}')"
echo "rollback if needed: docker rm -f __CONTAINER__, then the same docker run on $PREV"
'@
  $noSwapFlag = '0'
  if ($NoSwap) { $noSwapFlag = '1' }
  $skipIdleFlag = '0'
  if ($SkipIdleCheck) { $skipIdleFlag = '1' }
  $deploy = $deploy.Replace('__DIR__', $RemoteDir).Replace('__SHA__', $sha).Replace('__HASH__', $hash).Replace('__NOSWAP__', $noSwapFlag).Replace('__SKIPIDLE__', $skipIdleFlag)
  $deploy = $deploy.Replace('__CONTAINER__', $Container).Replace('__ENV__', $envFile).Replace('__LOGS__', $logsDir).Replace('__PORT__', "$Port")
  $deployFile = Join-Path $WorkDir "deploy-$sha-$stamp.sh"
  Write-LfFile $deployFile $deploy

  if ($NoSwap) { Write-Step '6. checksum on the box, then stop (-NoSwap)' } else { Write-Step '6 to 8. checksum, quiet wait, swap, checks and tidy, on the box' }
  Invoke-Native 'the deploy on the box' { & $plink @sshArgs $target -m $deployFile }
  Remove-Item -Force $gz

  if (-not $NoSwap -and $PublicUrl) {
    Write-Step "public health at $PublicUrl"
    $public = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 "$PublicUrl/api/health").Content
    Write-Host $public
    if ($public -notmatch "`"commit`":`"$sha`"") { Stop-Deploy "the public address does not name $sha yet" }
  }

  Write-Host ''
  if ($NoSwap) { Write-Host "done: $sha built and copied, the box is unchanged" -ForegroundColor Green } else { Write-Host "done: the box runs $sha" -ForegroundColor Green }
  Write-Host "log: $logFile"
}
finally {
  Stop-Transcript | Out-Null
}
