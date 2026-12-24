param(
  [Parameter(Mandatory = $true)][string]$OpsFile
)

# NetWatch installer helper: runs ONLY a fixed list of operations from a JSON file.
# It is either run directly (already elevated) or started with "Run as administrator".
$ErrorActionPreference = 'Stop'
$ops = Get-Content -Raw -Encoding UTF8 -LiteralPath $OpsFile | ConvertFrom-Json

foreach ($op in @($ops)) {
  switch ([string]$op.type) {
    'firewall-add' {
      Remove-NetFirewallRule -DisplayName $op.name -ErrorAction SilentlyContinue | Out-Null
      $params = @{
        DisplayName = [string]$op.name
        Direction   = 'Inbound'
        Protocol    = 'TCP'
        LocalPort   = [int]$op.port
        Action      = 'Allow'
        Profile     = [string]$op.profiles
      }
      if ($op.remote) { $params.RemoteAddress = [string]$op.remote }
      New-NetFirewallRule @params | Out-Null
    }
    'firewall-remove' {
      Remove-NetFirewallRule -DisplayName ([string]$op.name) -ErrorAction SilentlyContinue | Out-Null
    }
    'trust-add-machine' {
      & certutil.exe -addstore -f Root $op.path | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Warning "certutil addstore returned $LASTEXITCODE (certificate may already be trusted)" }
    }
    'trust-remove-machine' {
      & certutil.exe -delstore Root ([string]$op.thumbprint) | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Warning "certutil delstore returned $LASTEXITCODE (certificate may not be present)" }
    }
    'acl-lock' {
      $path = [string]$op.path
      & icacls.exe $path /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "$($env:USERNAME):(OI)(CI)F" | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Warning "icacls returned $LASTEXITCODE for $path" }
    }
    default {
      throw "Unsupported installer operation: $($op.type)"
    }
  }
}
exit 0
