param(
  [int]$Port = 17890
)

# Windows OCR helper for the "Translate Sidebar" extension.
# Runs a tiny localhost-only HTTP server (TcpListener) and performs OCR using the
# OCR engine that ships with Windows 10/11 (Windows.Media.Ocr). No API key and
# no Internet connection are needed. Requires Windows PowerShell 5.1.

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$script:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

function Await($WinRtTask, $ResultType) {
  $asTask = $script:asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

function Get-AutoOcrEngine {
  $available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
  if ($available.Count -eq 0) {
    throw 'No Windows OCR language packs are installed.'
  }
  # Prefer Chinese (it reads Latin text too), then English, then anything else.
  $preferred = @('zh-Hans-CN', 'zh-Hans', 'zh-Hant-TW', 'zh-Hant-HK', 'zh-Hant', 'en-US', 'en-GB', 'ja-JP', 'ko-KR')
  foreach ($tag in $preferred) {
    $match = $available | Where-Object { $_.LanguageTag -ieq $tag } | Select-Object -First 1
    if ($match) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($match)
      if ($engine) {
        return @{ engine = $engine; language = [string]$match.LanguageTag }
      }
    }
  }
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($engine) {
    return @{ engine = $engine; language = 'auto' }
  }
  throw 'Could not create a Windows OCR engine.'
}

function Get-OcrEngineByLanguage([string]$Language) {
  if (-not $Language -or $Language -eq 'auto') {
    return Get-AutoOcrEngine
  }
  $available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
  $match = $available | Where-Object { $_.LanguageTag -ieq $Language } | Select-Object -First 1
  if (-not $match) {
    $installed = ($available | ForEach-Object { $_.LanguageTag }) -join ', '
    throw "Windows OCR language '$Language' is not installed. Installed: $installed"
  }
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($match)
  if (-not $engine) {
    throw "Could not create the OCR engine for $Language"
  }
  return @{ engine = $engine; language = [string]$match.LanguageTag }
}

function Get-OcrText([byte[]]$ImageBytes, [string]$Language) {
  $choice = Get-OcrEngineByLanguage $Language
  $memory = New-Object System.IO.MemoryStream(, $ImageBytes)
  $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await ($choice.engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $text = [string]$result.Text
  if ($result.Lines -and $result.Lines.Count -gt 0) {
    $text = (@($result.Lines | ForEach-Object { [string]$_.Text }) -join "`n")
  }
  return @{ text = $text; language = [string]$choice.language }
}

function Send-HttpResponse($Stream, [int]$StatusCode, [string]$StatusText, [string]$ContentType, [byte[]]$BodyBytes) {
  $head = "HTTP/1.1 $StatusCode $StatusText`r`nContent-Type: $ContentType`r`nContent-Length: $($BodyBytes.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
  $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
  $Stream.Write($headBytes, 0, $headBytes.Length)
  if ($BodyBytes.Length -gt 0) {
    $Stream.Write($BodyBytes, 0, $BodyBytes.Length)
  }
  $Stream.Flush()
}

function Send-Json($Stream, [int]$StatusCode, [string]$StatusText, $Object) {
  $json = $Object | ConvertTo-Json -Compress -Depth 5
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  Send-HttpResponse $Stream $StatusCode $StatusText 'application/json; charset=utf-8' $bytes
}

try {
  $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
  $listener.Start()
} catch {
  Write-Host ''
  Write-Host "Could not listen on 127.0.0.1:$Port : $($_.Exception.Message)"
  Write-Host 'The helper may already be running, or the port is used by another program.'
  Write-Host 'Close the other helper window first. To use another port, pass it as an argument,'
  Write-Host 'e.g. start-windows-ocr.cmd 17891 and update the OCR helper address in the extension.'
  Read-Host 'Press Enter to close'
  exit 1
}

$installed = (@([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) | ForEach-Object { $_.LanguageTag }) -join ', '
Write-Host ''
Write-Host '  Windows OCR Helper is running'
Write-Host "  Address : http://127.0.0.1:$Port/ocr"
Write-Host "  Languages installed in Windows: $installed"
Write-Host '  Keep this window open while using screenshot translation.'
Write-Host '  Press Ctrl+C to stop.'
Write-Host ''

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 15000
      $stream = $client.GetStream()
      $buffer = New-Object byte[] 8192
      $memory = New-Object System.IO.MemoryStream
      $headerEnd = -1

      while ($headerEnd -lt 0) {
        $read = $stream.Read($buffer, 0, $buffer.Length)
        if ($read -le 0) { break }
        $memory.Write($buffer, 0, $read)
        $bytes = $memory.ToArray()
        for ($i = 0; $i -le ($bytes.Length - 4); $i++) {
          if ($bytes[$i] -eq 13 -and $bytes[$i + 1] -eq 10 -and $bytes[$i + 2] -eq 13 -and $bytes[$i + 3] -eq 10) {
            $headerEnd = $i
            break
          }
        }
        if ($memory.Length -gt 20000000) { throw 'Request headers are too large.' }
      }

      if ($headerEnd -lt 0) {
        continue
      }

      $all = $memory.ToArray()
      $headerText = [System.Text.Encoding]::ASCII.GetString($all, 0, $headerEnd)
      $lines = $headerText -split "`r`n"
      $requestParts = $lines[0] -split ' '
      $method = $requestParts[0]
      $path = $requestParts[1]

      $headers = @{}
      for ($i = 1; $i -lt $lines.Length; $i++) {
        $colon = $lines[$i].IndexOf(':')
        if ($colon -gt 0) {
          $headers[$lines[$i].Substring(0, $colon).Trim().ToLowerInvariant()] = $lines[$i].Substring($colon + 1).Trim()
        }
      }

      $contentLength = 0
      if ($headers.ContainsKey('content-length')) {
        $parsedLength = 0
        if ([int]::TryParse($headers['content-length'], [ref]$parsedLength)) { $contentLength = $parsedLength }
      }

      $bodyStart = $headerEnd + 4
      $bodyMemory = New-Object System.IO.MemoryStream
      if ($all.Length -gt $bodyStart) {
        $bodyMemory.Write($all, $bodyStart, $all.Length - $bodyStart)
      }
      while ($bodyMemory.Length -lt $contentLength) {
        $read = $stream.Read($buffer, 0, $buffer.Length)
        if ($read -le 0) { break }
        $bodyMemory.Write($buffer, 0, $read)
      }
      $bodyBytes = $bodyMemory.ToArray()
      if ($bodyBytes.Length -lt $contentLength) {
        Send-Json $stream 400 'Bad Request' @{ ok = $false; error = 'Incomplete request body.' }
        $client.Close()
        continue
      }

      if ($method -eq 'OPTIONS') {
        Send-HttpResponse $stream 204 'No Content' 'text/plain' ([byte[]]@())
      } elseif ($method -eq 'GET' -and ($path -eq '/health' -or $path -eq '/')) {
        Send-Json $stream 200 'OK' @{ ok = $true; status = 'ready'; languages = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag }) }
      } elseif ($method -eq 'POST' -and ($path -eq '/ocr' -or $path -eq '/')) {
        try {
          $bodyText = [System.Text.Encoding]::UTF8.GetString($bodyBytes, 0, $contentLength)
          $payload = $bodyText | ConvertFrom-Json
          if (-not $payload.image) { throw 'Missing image field.' }
          $imageBytes = [Convert]::FromBase64String([string]$payload.image)
          $language = [string]$payload.language
          $result = Get-OcrText $imageBytes $language
          Send-Json $stream 200 'OK' @{ ok = $true; text = $result.text; language = $result.language }
          Write-Host ("OCR OK: image {0} bytes, language {1}" -f $imageBytes.Length, $result.language)
        } catch {
          Send-Json $stream 500 'Internal Server Error' @{ ok = $false; error = $_.Exception.Message }
          Write-Host ("OCR error: " + $_.Exception.Message)
        }
      } else {
        Send-Json $stream 404 'Not Found' @{ ok = $false; error = 'Use POST /ocr.' }
      }
    } catch {
      Write-Host ("Request error: " + $_.Exception.Message)
    } finally {
      if ($client) { $client.Close() }
    }
  }
} finally {
  $listener.Stop()
}
