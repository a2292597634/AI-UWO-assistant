#requires -Version 7.2
# 只讀新端部署中繼資料及參考表，輸出至全新的本機目錄。不查使用者文件。
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('references','fleet','release')][string]$Kind,
  [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$envId = 'uwo-staging-d4guwh8hyd3932655'
$appId = 'wxd0bc7afdc9cd334a'
if ((Get-Content -LiteralPath (Join-Path $root 'project.config.json') -Raw | ConvertFrom-Json).appid -cne $appId -or
    (Get-Content -LiteralPath (Join-Path $root 'cloudbaserc.json') -Raw | ConvertFrom-Json).envId -cne $envId) {
  throw '新端目標不符，未查詢雲端'
}
$dest = [IO.Path]::GetFullPath($OutputDirectory,(Get-Location).Path)
if (Test-Path -LiteralPath $dest) { throw '請指定尚未建立的快照目錄' }
$cli = (Get-Command tcb.ps1 -CommandType ExternalScript).Source

function Read-CloudMetadata([string]$Service,[string]$Action,[hashtable]$InputFields) {
  if ("$Service/$Action" -cnotin 'scf/GetFunctionAddress','tcb/DescribeTable') { throw '不允許此操作' }
  $body = ConvertTo-Json -InputObject $InputFields -Compress
  $raw = & $cli -e $envId api $Service $Action --body $body --json 2>$null | Out-String
  if ($LASTEXITCODE -ne 0) { throw "讀回 $Action 失敗，請確認環境與唯讀權限" }
  # CLI 可能在 JSON 前顯示一般提示。不可把含臨時網址的原文輸出到日誌。
  try {
    $first = $raw.IndexOf('{')
    $result = $raw.Substring($first,$raw.LastIndexOf('}')-$first+1) | ConvertFrom-Json
    if ($null -eq $result.data) { throw '無資料' }
    return $result.data
  } catch { throw "無法解析 $Action 的結果" }
}

function Get-BytesHash([byte[]]$Bytes) {
  return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Bytes)).ToLowerInvariant()
}

function Write-SnapshotFile([string]$Name,[byte[]]$Bytes) {
  $stream = [IO.File]::Open((Join-Path $dest $Name),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
  try { $stream.Write($Bytes,0,$Bytes.Length) } finally { $stream.Dispose() }
  return Get-BytesHash $Bytes
}

function Read-DeploymentFiles([IO.Compression.ZipArchive]$Archive,[string]$Name) {
  # 只保留受控檔名和原始位元組摘要，封裝包不解壓至磁碟，也不執行其中程式。
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $Archive.Entries) {
    $path = $entry.FullName -creplace '^\./',''
    # 略過依賴前先確認分段，不能讓相對路徑越出該目錄或與受控檔同名。
    if ($path -cmatch '(^|/)\.{1,2}(/|$)|^/|//|[\\:]') { throw "部署包 $Name 有無法辨識的路徑" }
    if (!$entry.Name -or $path.StartsWith('node_modules/',[StringComparison]::Ordinal)) { continue }
    foreach ($part in $path.Split('/')) {
      if ($part -cnotmatch '^[-A-Za-z0-9_][.A-Za-z0-9_-]*\z' -or $part.EndsWith('.') -or $part -eq 'node_modules') {
        throw "部署包 $Name 有無法辨識的檔案"
      }
    }
    if (!$seen.Add($path)) { throw "部署包 $Name 檔名重複" }
    $stream = $entry.Open()
    try {
      $sha256 = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant()
    } finally { $stream.Dispose() }
    [pscustomobject]@{name=$Name;path=$path;sha256=$sha256}
  }
}

function Read-DeployedFunction([string]$Name) {
  $meta = Read-CloudMetadata scf GetFunctionAddress @{Namespace=$envId;FunctionName=$Name}
  $http = [Net.Http.HttpClientHandler]::new()
  $http.AllowAutoRedirect = $false
  $client = [Net.Http.HttpClient]::new($http)
  try {
    $url = [Uri]$meta.Url
    if ($url.Scheme -ne 'https' -or !$url.Host.EndsWith('.myqcloud.com') -or !$url.IsDefaultPort -or $url.UserInfo) { throw '來源不符' }
    $bytes = $client.GetByteArrayAsync($url).GetAwaiter().GetResult()
  } catch { throw "無法取得 $Name 部署包" } finally { $client.Dispose() }
  $hash = Get-BytesHash $bytes
  if ($meta.CodeSha256 -cnotin $hash,[Convert]::ToBase64String([Convert]::FromHexString($hash))) { throw '雲端部署包摘要不符' }
  $archive = [IO.Compression.ZipArchive]::new([IO.MemoryStream]::new($bytes))
  try {
    if ($Kind -eq 'release') {
      foreach ($file in (Read-DeploymentFiles $archive $Name)) { $deploymentFiles.Add($file) }
    }
    if ($Name -cnotin 'officer-maintenance','officer-custom') { return @{zipSha256=$hash} }
    $entries = @($archive.Entries | Where-Object { $_.FullName -cin 'reference-data.json','./reference-data.json' })
    if ($entries.Count -ne 1) {throw "無法唯一定位 $Name 參考表"}
    $inputStream = $entries[0].Open()
    $buffer = [IO.MemoryStream]::new()
    try {
      $inputStream.CopyTo($buffer)
      $refHash = Write-SnapshotFile "$Name.json" $buffer.ToArray()
    } finally { $buffer.Dispose(); $inputStream.Dispose() }
    return @{zipSha256=$hash;referenceSha256=$refHash}
  } finally { $archive.Dispose() }
}

New-Item -ItemType Directory -Path $dest | Out-Null
$receipt = @{appid=$appId;envId=$envId}
if ($Kind -in 'references','release') {
  $receipt.functions = @{}
  $names = @('officer-maintenance','officer-custom')
  if ($Kind -eq 'release') {
    $names += @('coupon-redemption','fleet-config','game-announcement-subscriptions',
      'game-announcements','game-announcements-sync','major-event-reminder',
      'major-event-reminder-worker','message-board','message-board-events')
    $deploymentFiles = [Collections.Generic.List[object]]::new()
  }
  foreach ($fn in $names) {
    $receipt.functions[$fn] = Read-DeployedFunction $fn
  }
  if ($Kind -eq 'release') {
    $receipt.kind = 'release'
    $json = ConvertTo-Json -InputObject $deploymentFiles.ToArray() -Depth 4
    $receipt.functionFilesSha256 = Write-SnapshotFile 'function-files.json' ([Text.Encoding]::UTF8.GetBytes($json))
  }
}
if ($Kind -in 'fleet','release') {
  $receipt.collection = 'fleet_configs'
  $table = Read-CloudMetadata tcb DescribeTable @{EnvId=$envId;TableName=$receipt.collection}
  $definition = @{ IndexNum=$table.IndexNum; Indexes=@($table.Indexes | Select-Object Name, Keys, Unique, Sparse, PartialFilterExpression) }
  $json = ConvertTo-Json -InputObject $definition -Depth 10
  $receipt.indexesSha256 = Write-SnapshotFile 'fleet-indexes.json' ([Text.Encoding]::UTF8.GetBytes($json))
}
$receipt.capturedAt = [DateTimeOffset]::UtcNow.ToString('o')
$info = ConvertTo-Json -InputObject $receipt -Depth 5
$null = Write-SnapshotFile 'readback.json' ([Text.Encoding]::UTF8.GetBytes($info))
Write-Output "快照已寫入 $dest，請繼續核對 $Kind 的內容"
