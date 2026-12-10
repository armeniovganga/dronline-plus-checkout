<?php
// Proxy para a app Node do checkout em alojamento cPanel partilhado, onde não é possível
// recarregar o Apache nem usar ProxyPass. A app corre só em 127.0.0.1 (ver deploy/cpanel/run.sh).
// Encaminha método, cabeçalhos e corpo sem alterações (o webhook do Stripe precisa do corpo intacto).
$target = 'http://127.0.0.1:3417' . $_SERVER['REQUEST_URI'];
$method = $_SERVER['REQUEST_METHOD'];
$skip = ['host', 'connection', 'content-length', 'accept-encoding', 'expect'];
$headers = ['Expect:'];
foreach (getallheaders() as $k => $v) {
    if (!in_array(strtolower($k), $skip, true)) $headers[] = "$k: $v";
}
$headers[] = 'X-Forwarded-For: ' . $_SERVER['REMOTE_ADDR'];
$headers[] = 'X-Forwarded-Proto: https';
$headers[] = 'X-Forwarded-Host: ' . $_SERVER['HTTP_HOST'];

$ch = curl_init($target);
curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HEADER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 3,
    CURLOPT_TIMEOUT => 40,
]);
if ($method === 'HEAD') curl_setopt($ch, CURLOPT_NOBODY, true);
elseif ($method !== 'GET') curl_setopt($ch, CURLOPT_POSTFIELDS, file_get_contents('php://input'));

$resp = curl_exec($ch);
if ($resp === false) {
    http_response_code(502);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo 'The checkout is temporarily unavailable. Please try again in a minute.';
    exit;
}
$headerSize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
http_response_code(curl_getinfo($ch, CURLINFO_RESPONSE_CODE));
foreach (explode("\r\n", substr($resp, 0, $headerSize)) as $line) {
    if (strpos($line, ':') === false) continue;
    [$k, $v] = explode(':', $line, 2);
    if (in_array(strtolower(trim($k)), ['transfer-encoding', 'connection', 'content-length', 'keep-alive'], true)) continue;
    header(trim($k) . ': ' . trim($v), false);
}
echo substr($resp, $headerSize);
