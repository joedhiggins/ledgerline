#Requires -Version 5.1
<#
.SYNOPSIS
  Serves the Ledgerline offline app at http://localhost:8787/

.DESCRIPTION
  Put this script next to the app folder from the offline zip and run it.
  Static files accept GET and HEAD on localhost port 8787 only.
  GET /api/models and POST /api/chat forward to the model API when a key is
  available. The key stays in this process. It is not written to disk, not
  sent to the browser, and not logged. With no key those routes report that
  AI is not configured, and the board still loads.
  It does not need administrator rights or a URL reservation.
  Close the window, or press Ctrl+C, to stop.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\ledgerline-serve.ps1
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
    # Newer runtimes already negotiate TLS.
}

$script:Prefix = 'http://localhost:8787/'
$script:Stopping = $false
$script:ApiKey = $null
$script:ChatBusy = $false
$script:ModelBase = 'https://api.genai.mil/v1'

function Get-MimeType([string]$FullPath) {
    $extension = [System.IO.Path]::GetExtension($FullPath)
    if ([string]::IsNullOrEmpty($extension)) {
        return 'application/octet-stream'
    }
    switch ($extension.ToLowerInvariant()) {
        '.html' { return 'text/html; charset=utf-8' }
        '.htm' { return 'text/html; charset=utf-8' }
        '.js' { return 'application/javascript; charset=utf-8' }
        '.mjs' { return 'application/javascript; charset=utf-8' }
        '.css' { return 'text/css; charset=utf-8' }
        '.json' { return 'application/json; charset=utf-8' }
        '.svg' { return 'image/svg+xml' }
        '.txt' { return 'text/plain; charset=utf-8' }
        '.png' { return 'image/png' }
        '.ico' { return 'image/x-icon' }
        '.map' { return 'application/json; charset=utf-8' }
        '.woff' { return 'font/woff' }
        '.woff2' { return 'font/woff2' }
        default { return 'application/octet-stream' }
    }
}

function Get-AppRoot {
    if ([string]::IsNullOrEmpty($PSScriptRoot)) {
        throw 'Run this file with powershell -File .\ledgerline-serve.ps1 so the app folder can be found next to it.'
    }
    $root = Join-Path $PSScriptRoot 'app'
    if (-not (Test-Path -LiteralPath $root -PathType Container)) {
        throw "Could not find the app folder next to this script: $root"
    }
    $full = [System.IO.Path]::GetFullPath($root)
    if (-not $full.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
        $full = $full + [System.IO.Path]::DirectorySeparatorChar
    }
    return $full
}

function Resolve-RequestFile([string]$RootFull, [string]$AbsolutePath) {
    if ([string]::IsNullOrEmpty($AbsolutePath)) { return $null }
    if ($AbsolutePath.Length -gt 512) { return $null }
    if ($AbsolutePath.IndexOf([char]0) -ge 0) { return $null }
    if ($AbsolutePath.IndexOf('\') -ge 0) { return $null }
    if ($AbsolutePath.IndexOf(':') -ge 0) { return $null }

    $relative = $AbsolutePath.TrimStart('/')
    if ($relative -eq '') { $relative = 'index.html' }

    $segments = $relative.Split('/')
    $combined = $RootFull
    foreach ($segment in $segments) {
        if ($segment -eq '' -or $segment -eq '.' -or $segment -eq '..') { return $null }
        $combined = Join-Path $combined $segment
    }

    $full = [System.IO.Path]::GetFullPath($combined)
    if (-not $full.StartsWith($RootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $null
    }

    if (Test-Path -LiteralPath $full -PathType Container) {
        $index = Join-Path $full 'index.html'
        if (-not $index.StartsWith($RootFull, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
        $full = $index
    }

    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { return $null }

    $item = Get-Item -LiteralPath $full -Force
    $reparse = [System.IO.FileAttributes]::ReparsePoint
    if (($item.Attributes -band $reparse) -ne 0) { return $null }
    return $full
}

function Convert-Text([string]$Text) {
    $utf8 = New-Object System.Text.UTF8Encoding $false
    return ,$utf8.GetBytes($Text)
}

# Windows PowerShell 5.1 stops ConvertTo-Json at depth 2 unless this is set.
function ConvertTo-DeepJson($Value) {
    return (ConvertTo-Json -InputObject $Value -Depth 20 -Compress)
}

function Write-Bytes($Response, [int]$Status, [byte[]]$Body, [string]$ContentType, [bool]$IncludeBody) {
    $Response.StatusCode = $Status
    $Response.ContentType = $ContentType
    $Response.KeepAlive = $false
    $Response.Headers.Add('X-Content-Type-Options', 'nosniff')
    $Response.Headers.Add('Cache-Control', 'no-store')
    if ($null -eq $Body) { $Body = New-Object byte[] 0 }
    $Response.ContentLength64 = $Body.Length
    if ($IncludeBody -and $Body.Length -gt 0) {
        $Response.OutputStream.Write($Body, 0, $Body.Length)
    }
}

function Write-Json($Response, [int]$Status, [string]$Json, [bool]$IncludeBody) {
    Write-Bytes $Response $Status (Convert-Text $Json) 'application/json; charset=utf-8' $IncludeBody
}

function Test-LocalHost([string]$HostName) {
    return $HostName -eq 'localhost' -or $HostName -eq '127.0.0.1' -or $HostName -eq '::1' -or $HostName -eq '[::1]'
}

function Initialize-ApiKey {
    $script:ApiKey = $null
    if ($env:GENAI_API_KEY) {
        $script:ApiKey = $env:GENAI_API_KEY
        [Console]::Out.WriteLine('Using the model API key from the environment. It stays in this process.')
        return
    }
    $interactive = $false
    try {
        $interactive = -not [Console]::IsInputRedirected
    } catch {
        $interactive = $true
    }
    if (-not $interactive) {
        [Console]::Out.WriteLine('No model API key. The assistant will show that AI is not configured.')
        return
    }
    try {
        $secKey = Read-Host 'Model API key (press Enter to run without the assistant)' -AsSecureString
        if ($null -eq $secKey -or $secKey.Length -eq 0) {
            [Console]::Out.WriteLine('No model API key. The assistant will show that AI is not configured.')
            return
        }
        $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secKey)
        try {
            $script:ApiKey = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        }
        if ([string]::IsNullOrWhiteSpace($script:ApiKey)) {
            $script:ApiKey = $null
            [Console]::Out.WriteLine('No model API key. The assistant will show that AI is not configured.')
        } else {
            [Console]::Out.WriteLine('Model API key is held in memory for this process only.')
        }
    } catch {
        $script:ApiKey = $null
        [Console]::Out.WriteLine('No model API key. The assistant will show that AI is not configured.')
    }
}

function Read-RequestText($Request) {
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $reader = New-Object System.IO.StreamReader($Request.InputStream, $utf8)
    try {
        return $reader.ReadToEnd()
    } finally {
        $reader.Close()
    }
}

function Get-ErrorDetail($ErrorRecord) {
    $detail = $ErrorRecord.Exception.Message
    if ($ErrorRecord.ErrorDetails -and $ErrorRecord.ErrorDetails.Message) {
        $detail = [string]$ErrorRecord.ErrorDetails.Message
    }
    $response = $null
    try { $response = $ErrorRecord.Exception.Response } catch { $response = $null }
    if ($null -ne $response) {
        try {
            $stream = $response.GetResponseStream()
            if ($null -ne $stream) {
                $sr = New-Object System.IO.StreamReader($stream)
                $body = $sr.ReadToEnd()
                $sr.Close()
                if (-not [string]::IsNullOrWhiteSpace($body)) {
                    $detail = $body
                }
            }
        } catch {
            # Keep the message already captured.
        }
    }
    return $detail
}

function Get-ErrorStatus($ErrorRecord) {
    $status = 502
    try {
        $response = $ErrorRecord.Exception.Response
        if ($null -ne $response) {
            $status = [int]$response.StatusCode
        }
    } catch {
        $status = 502
    }
    if ($status -lt 400 -or $status -gt 599) { $status = 502 }
    return $status
}

function Invoke-ModelApi([string]$Endpoint, [string]$Method, [byte[]]$Body) {
    $params = @{
        Uri = ($script:ModelBase + $Endpoint)
        Method = $Method
        Headers = @{
            Authorization = ('Bearer ' + $script:ApiKey)
            Accept = 'application/json'
        }
        UseBasicParsing = $true
        TimeoutSec = 120
    }
    if ($null -ne $Body) {
        $params.Body = $Body
        $params.ContentType = 'application/json; charset=utf-8'
    }
    try {
        $res = Invoke-WebRequest @params
        return @{ Ok = $true; Status = [int]$res.StatusCode; Text = [string]$res.Content }
    } catch {
        return @{ Ok = $false; Status = (Get-ErrorStatus $_); Text = (Get-ErrorDetail $_) }
    }
}

function Write-ApiResult($Response, $Result, [bool]$IncludeBody) {
    $text = [string]$Result.Text
    if ([string]::IsNullOrWhiteSpace($text)) {
        $text = ConvertTo-DeepJson @{ error = 'The model API returned an empty body.' }
    }
    Write-Json $Response ([int]$Result.Status) $text $IncludeBody
}

function Invoke-ApiRoute($Request, $Response, [string]$Method) {
    $path = $Request.Url.AbsolutePath
    $includeBody = $Method -ne 'HEAD'
    [Console]::Out.WriteLine(('{0} {1}' -f $Method, $path))
    if ([string]::IsNullOrWhiteSpace($script:ApiKey)) {
        $missing = ConvertTo-DeepJson @{ error = 'AI not configured' }
        Write-Json $Response 503 $missing $includeBody
        return
    }
    if ($path -eq '/api/models') {
        if ($Method -ne 'GET' -and $Method -ne 'HEAD') {
            $Response.Headers.Add('Allow', 'GET, HEAD')
            Write-Json $Response 405 (ConvertTo-DeepJson @{ error = 'Method not allowed' }) $true
            return
        }
        $result = Invoke-ModelApi '/models' 'GET' $null
        Write-ApiResult $Response $result $includeBody
        return
    }
    if ($path -eq '/api/chat') {
        if ($Method -ne 'POST') {
            $Response.Headers.Add('Allow', 'POST')
            Write-Json $Response 405 (ConvertTo-DeepJson @{ error = 'Method not allowed' }) $true
            return
        }
        if ($script:ChatBusy) {
            Write-Json $Response 429 (ConvertTo-DeepJson @{ error = 'A model request is already running.' }) $true
            return
        }
        $raw = Read-RequestText $Request
        if ([string]::IsNullOrWhiteSpace($raw)) {
            Write-Json $Response 400 (ConvertTo-DeepJson @{ error = 'The request body was empty.' }) $true
            return
        }
        if ($raw.Length -gt 1500000) {
            Write-Json $Response 413 (ConvertTo-DeepJson @{ error = 'The request body is too large.' }) $true
            return
        }
        $parsed = $null
        try {
            $parsed = $raw | ConvertFrom-Json
        } catch {
            Write-Json $Response 400 (ConvertTo-DeepJson @{ error = 'The request body was not JSON.' }) $true
            return
        }
        $streamSet = $false
        $streamValue = $null
        foreach ($prop in @($parsed.PSObject.Properties)) {
            if ($prop.Name -eq 'stream') {
                $streamSet = $true
                $streamValue = $prop.Value
            }
        }
        if (-not $streamSet -or ($streamValue -ne $false)) {
            Write-Json $Response 400 (ConvertTo-DeepJson @{ error = 'stream must be false.' }) $true
            return
        }
        $script:ChatBusy = $true
        try {
            # Forward the browser's UTF-8 JSON as-is. Rebuilding it here would
            # unwrap one-element arrays on Windows PowerShell 5.1. Bodies this
            # script creates use ConvertTo-Json -Depth 20 instead.
            $utf8 = New-Object System.Text.UTF8Encoding $false
            $result = Invoke-ModelApi '/chat/completions' 'POST' ($utf8.GetBytes($raw))
            Write-ApiResult $Response $result $true
        } finally {
            $script:ChatBusy = $false
        }
        return
    }
    Write-Json $Response 404 (ConvertTo-DeepJson @{ error = 'Not found' }) $includeBody
}

Initialize-ApiKey

$script:RootFull = Get-AppRoot
$script:Listener = New-Object System.Net.HttpListener
$script:Listener.Prefixes.Add($script:Prefix)

try {
    $script:Listener.Start()
} catch {
    [Console]::Error.WriteLine('Could not listen on http://localhost:8787/.')
    [Console]::Error.WriteLine($_.Exception.Message)
    $script:Listener.Close()
    exit 1
}

try {
    [Console]::add_CancelKeyPress({
        param($sender, $eventArgs)
        $eventArgs.Cancel = $true
        $script:Stopping = $true
        if ($script:Listener.IsListening) {
            $script:Listener.Stop()
        }
    })
} catch {
    # Some hosts do not expose Console cancel events. Closing the window still ends the process.
}

[Console]::Out.WriteLine('Ledgerline offline is at http://localhost:8787/')
[Console]::Out.WriteLine('Close this window to stop the server.')

try {
    while ($script:Listener.IsListening -and -not $script:Stopping) {
        $pending = $null
        try {
            $pending = $script:Listener.BeginGetContext($null, $null)
        } catch {
            break
        }
        while (-not $pending.IsCompleted -and -not $script:Stopping) {
            [void]$pending.AsyncWaitHandle.WaitOne(250)
        }
        if ($script:Stopping -or -not $script:Listener.IsListening) { break }

        $context = $null
        try {
            $context = $script:Listener.EndGetContext($pending)
        } catch {
            break
        }

        $response = $context.Response
        try {
            $request = $context.Request
            $method = $request.HttpMethod
            $path = $request.Url.AbsolutePath
            if (-not (Test-LocalHost $request.Url.Host) -or $request.Url.Port -ne 8787) {
                Write-Bytes $response 403 (Convert-Text 'Forbidden') 'text/plain; charset=utf-8' $true
            } elseif ($path -eq '/api/models' -or $path -eq '/api/chat') {
                Invoke-ApiRoute $request $response $method
            } elseif ($method -ne 'GET' -and $method -ne 'HEAD') {
                $response.Headers.Add('Allow', 'GET, HEAD')
                Write-Bytes $response 405 (Convert-Text 'Method not allowed') 'text/plain; charset=utf-8' $true
            } else {
                $file = Resolve-RequestFile $script:RootFull $path
                $includeBody = $method -eq 'GET'
                if ($null -eq $file) {
                    Write-Bytes $response 404 (Convert-Text 'Not found') 'text/plain; charset=utf-8' $includeBody
                } else {
                    $bytes = [System.IO.File]::ReadAllBytes($file)
                    Write-Bytes $response 200 $bytes (Get-MimeType $file) $includeBody
                }
            }
        } catch {
            try {
                Write-Bytes $response 500 (Convert-Text 'Server error') 'text/plain; charset=utf-8' $true
            } catch {
                # The client may already have gone away.
            }
        } finally {
            try { $response.Close() } catch { }
        }
    }
} finally {
    if ($script:Listener.IsListening) {
        $script:Listener.Stop()
    }
    $script:Listener.Close()
    [Console]::Out.WriteLine('Ledgerline offline server stopped.')
}
