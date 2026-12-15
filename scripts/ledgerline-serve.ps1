#Requires -Version 5.1
<#
.SYNOPSIS
  Serves the Ledgerline offline app at http://localhost:8787/

.DESCRIPTION
  Put this script next to the app folder from the offline zip and run it.
  The server accepts GET and HEAD on localhost port 8787 only.
  It does not need administrator rights or a URL reservation.
  Close the window, or press Ctrl+C, to stop.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\ledgerline-serve.ps1
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

$script:Prefix = 'http://localhost:8787/'
$script:Stopping = $false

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

function Test-LocalHost([string]$HostName) {
    return $HostName -eq 'localhost' -or $HostName -eq '127.0.0.1' -or $HostName -eq '::1' -or $HostName -eq '[::1]'
}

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
            if (-not (Test-LocalHost $request.Url.Host) -or $request.Url.Port -ne 8787) {
                Write-Bytes $response 403 (Convert-Text 'Forbidden') 'text/plain; charset=utf-8' $true
            } elseif ($method -ne 'GET' -and $method -ne 'HEAD') {
                $response.Headers.Add('Allow', 'GET, HEAD')
                Write-Bytes $response 405 (Convert-Text 'Method not allowed') 'text/plain; charset=utf-8' $true
            } else {
                $file = Resolve-RequestFile $script:RootFull $request.Url.AbsolutePath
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
