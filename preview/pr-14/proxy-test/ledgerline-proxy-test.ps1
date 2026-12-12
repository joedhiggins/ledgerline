#Requires -Version 5.1
<#
  Throwaway local proxy for the proxy-test page.
  Windows PowerShell 5.1. No modules.

  Download ledgerline-proxy-test.ps1, or rename the .txt copy to that name, then:

    powershell -ExecutionPolicy Bypass -File .\ledgerline-proxy-test.ps1

  Listens on http://localhost:8080/ so a non-admin account can bind it.
  http://127.0.0.1:8080/ is a different prefix. Uncomment it only after an
  administrator reserves it:

    netsh http add urlacl url=http://127.0.0.1:8080/ user=$env:USERNAME

  The key is read once into a SecureString and kept in this process.
  It is not written to disk and not printed.
#>

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Default prefix. Non-admin HttpListener usually cannot bind 127.0.0.1 without a urlacl.
$ListenPrefix = 'http://localhost:8080/'
# $ListenPrefix = 'http://127.0.0.1:8080/'

$Upstream = 'https://api.genai.mil'
$AllowedOrigin = 'https://joedhiggins.github.io'
$AllowedPaths = @('/v1/models', '/v1/chat/completions')

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
  Write-Host 'Could not enable TLS 1.2. Upstream calls may fail on this machine.'
}

function Get-PlainSecureString {
  param([Security.SecureString]$Secure)
  if (-not $Secure -or $Secure.Length -eq 0) {
    return ''
  }
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  } finally {
    if ($ptr -ne [IntPtr]::Zero) {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    }
  }
}

function ConvertTo-ErrorJson {
  param([string]$Message)
  $payload = New-Object PSObject -Property @{ error = $Message }
  return ($payload | ConvertTo-Json -Compress)
}

function Send-ProxyResponse {
  param(
    [System.Net.HttpListenerResponse]$Response,
    [int]$Status,
    [string]$Text,
    [switch]$Preflight
  )
  # Every response needs the origin header, or the browser hides status and body.
  $Response.Headers['Access-Control-Allow-Origin'] = $AllowedOrigin
  $Response.Headers['Access-Control-Allow-Private-Network'] = 'true'
  $Response.Headers['Vary'] = 'Origin'
  if ($Preflight) {
    $Response.Headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    $Response.Headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization'
  }
  $Response.StatusCode = $Status
  if ($Preflight -or [string]::IsNullOrEmpty($Text)) {
    $Response.ContentLength64 = 0
  } else {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
    $Response.ContentType = 'application/json; charset=utf-8'
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
  }
  $Response.OutputStream.Close()
  $Response.Close()
}

function Read-RequestText {
  param([System.Net.HttpListenerRequest]$Request)
  if (-not $Request.HasEntityBody) {
    return ''
  }
  $reader = New-Object IO.StreamReader($Request.InputStream, [Text.Encoding]::UTF8)
  try {
    $text = $reader.ReadToEnd()
  } finally {
    $reader.Close()
  }
  if ($text.Length -gt 1000000) {
    throw 'Request body is too large.'
  }
  return $text
}

function Get-WebError {
  param($ErrorRecord)
  $response = $null
  if ($ErrorRecord.Exception -and $ErrorRecord.Exception.Response) {
    $response = $ErrorRecord.Exception.Response
  } elseif ($ErrorRecord.Exception.InnerException -and $ErrorRecord.Exception.InnerException.Response) {
    $response = $ErrorRecord.Exception.InnerException.Response
  }
  $body = ''
  $status = 0
  if ($response) {
    try { $status = [int]$response.StatusCode } catch { $status = 0 }
    try {
      $stream = $response.GetResponseStream()
      if ($stream) {
        $reader = New-Object IO.StreamReader($stream)
        $body = $reader.ReadToEnd()
        $reader.Close()
      }
    } catch {
      $body = ''
    }
  }
  if (-not $body -and $ErrorRecord.ErrorDetails -and $ErrorRecord.ErrorDetails.Message) {
    $body = [string]$ErrorRecord.ErrorDetails.Message
  }
  if ($status -eq 0) {
    $status = 502
    if (-not $body) {
      $body = ConvertTo-ErrorJson $ErrorRecord.Exception.Message
    }
  }
  return @{ Status = $status; Body = $body }
}

function Invoke-Upstream {
  param(
    [string]$Method,
    [string]$Path,
    [string]$Body,
    [string]$Authorization
  )
  $uri = $Upstream.TrimEnd('/') + $Path
  $invoke = @{
    Uri             = $uri
    Method          = $Method
    UseBasicParsing = $true
    TimeoutSec      = 60
    ErrorAction     = 'Stop'
  }
  if ($Authorization) {
    $invoke.Headers = @{ Authorization = $Authorization }
  }
  if ($Method -eq 'POST') {
    $invoke.Body = $Body
    $invoke.ContentType = 'application/json; charset=utf-8'
  }
  try {
    $upstream = Invoke-WebRequest @invoke
    return @{ Status = [int]$upstream.StatusCode; Body = [string]$upstream.Content }
  } catch {
    $parsed = Get-WebError $_
    $Error.Clear()
    return $parsed
  }
}

function Handle-ProxyContext {
  param(
    [System.Net.HttpListenerContext]$Context,
    [Security.SecureString]$Key
  )
  $request = $Context.Request
  $method = $request.HttpMethod
  $path = $request.Url.AbsolutePath
  $origin = $request.Headers['Origin']
  $shownOrigin = $origin
  if ([string]::IsNullOrEmpty($shownOrigin)) { $shownOrigin = '-' }
  $when = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  Write-Host -NoNewline ("{0} {1} {2} Origin={3}" -f $when, $method, $path, $shownOrigin)
  $statusLabel = '-> handler-error'
  try {
    if ($origin -and -not [string]::Equals($origin.Trim(), $AllowedOrigin, [StringComparison]::OrdinalIgnoreCase)) {
      $statusLabel = '-> 403'
      Send-ProxyResponse -Response $Context.Response -Status 403 -Text (ConvertTo-ErrorJson 'Origin is not allowed.')
      return
    }

    $pathAllowed = $false
    foreach ($candidate in $AllowedPaths) {
      if ([string]::Equals($path, $candidate, [StringComparison]::Ordinal)) {
        $pathAllowed = $true
      }
    }
    if (-not $pathAllowed) {
      $statusLabel = '-> 404'
      Send-ProxyResponse -Response $Context.Response -Status 404 -Text (ConvertTo-ErrorJson 'Path is not allowed.')
      return
    }

    if ($method -eq 'OPTIONS') {
      $statusLabel = '-> 204'
      Send-ProxyResponse -Response $Context.Response -Status 204 -Preflight
      return
    }

    if ($method -ne 'GET' -and $method -ne 'POST') {
      $statusLabel = '-> 405'
      Send-ProxyResponse -Response $Context.Response -Status 405 -Text (ConvertTo-ErrorJson 'Method is not allowed.')
      return
    }

    $clientAuth = $request.Headers['Authorization']
    if ($clientAuth -and ($clientAuth.Contains("`r") -or $clientAuth.Contains("`n"))) {
      $statusLabel = '-> 400'
      Send-ProxyResponse -Response $Context.Response -Status 400 -Text (ConvertTo-ErrorJson 'Authorization header is not valid.')
      return
    }

    $body = ''
    if ($method -eq 'POST') {
      try {
        $body = Read-RequestText $request
      } catch {
        $statusLabel = '-> 413'
        Send-ProxyResponse -Response $Context.Response -Status 413 -Text (ConvertTo-ErrorJson $_.Exception.Message)
        return
      }
    }

    $authorization = ''
    if ($clientAuth) {
      $authorization = $clientAuth
    } elseif ($Key -and $Key.Length -gt 0) {
      $plain = Get-PlainSecureString $Key
      try {
        if ($plain.Contains("`r") -or $plain.Contains("`n")) {
          $statusLabel = '-> 400'
          Send-ProxyResponse -Response $Context.Response -Status 400 -Text (ConvertTo-ErrorJson 'The saved key is not valid.')
          return
        }
        $authorization = 'Bearer ' + $plain
      } finally {
        $plain = $null
      }
    }

    $result = Invoke-Upstream -Method $method -Path $path -Body $body -Authorization $authorization
    $authorization = $null
    $statusLabel = '-> upstream ' + $result.Status
    Send-ProxyResponse -Response $Context.Response -Status $result.Status -Text $result.Body
  } catch {
    if ($_.Exception -is [System.Management.Automation.PipelineStoppedException]) { throw }
    $statusLabel = '-> 500'
    try {
      Send-ProxyResponse -Response $Context.Response -Status 500 -Text (ConvertTo-ErrorJson 'Proxy failed before a response.')
    } catch {
      try { $Context.Response.Abort() } catch { }
    }
  } finally {
    Write-Host (' ' + $statusLabel)
  }
}

$secureKey = Read-Host -AsSecureString -Prompt 'Upstream API key (this process only; leave empty to require a key on each call)'
if ($secureKey.Length -gt 0) {
  Write-Host 'Key is stored in this process only. It will not be printed.'
} else {
  Write-Host 'No key entered. Calls without an Authorization header are forwarded without one.'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($ListenPrefix)

try {
  $listener.Start()
} catch {
  Write-Host ("Could not listen on {0}" -f $ListenPrefix)
  Write-Host $_.Exception.Message
  Write-Host 'localhost usually works without admin. 127.0.0.1 needs: netsh http add urlacl url=http://127.0.0.1:8080/ user=$env:USERNAME'
  exit 1
}

Write-Host ("Listening on {0}" -f $ListenPrefix)
Write-Host ("Forwarding {0} to {1}" -f ($AllowedPaths -join ', '), $Upstream)
Write-Host ("Browser Origin must be absent or {0}" -f $AllowedOrigin)
Write-Host 'Press Ctrl+C to stop.'

try {
  while ($listener.IsListening) {
    try {
      $context = $listener.GetContext()
    } catch [System.Net.HttpListenerException] {
      break
    } catch {
      if ($_.Exception -is [System.Management.Automation.PipelineStoppedException]) { throw }
      break
    }
    Handle-ProxyContext -Context $context -Key $secureKey
  }
} finally {
  if ($listener.IsListening) { $listener.Stop() }
  $listener.Close()
  if ($secureKey) { $secureKey.Dispose() }
  Write-Host 'Stopped.'
}
