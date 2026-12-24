<?php
declare(strict_types=1);

use Scriptwriter\FountainExporter;
use Scriptwriter\FountainTidy;

$number = fn (string $src): string => (new FountainExporter())->numbered($src);
$tidy = fn (string $src, ?int $from = null, ?int $to = null): array => (new FountainTidy())->tidy($src, $from, $to);
$labels = fn (string $src): array => (new FountainTidy())->labels($src);

// --- Numbering, then taking the numbers out, gives the script back ------------
$src = "Title: INT. THE MIND\nAuthor: Noi\n\nINT. HOUSE - DAY\n\nNoi waits.\n\nI/E. BUS - NIGHT  \n\n.A TITLE CARD\n\nNOI\nGo.\n";
$out = $tidy($number($src));
check($number($src) !== $src && $out['text'] === $src, 'numbered then tidied is the script as it was');
check($out['scenes'] === 3, 'and it counts the numbers it took out');
$crlf = str_replace("\n", "\r\n", $src);
check($tidy($number($crlf))['text'] === $crlf, 'CRLF line endings survive the round trip');
// The sample sits in scripts/ here and in writable/samples/ on the site.
$samples = array_merge(glob(__DIR__ . '/../scripts/*.fountain') ?: [], glob(__DIR__ . '/../../writable/samples/*.fountain') ?: []);
check($samples !== [], 'there is a sample screenplay to try');
foreach ($samples as $file) {
    $sample = (string) file_get_contents($file);
    check($tidy($number($sample))['text'] === $sample, 'round trip: ' . basename($file));
}

// --- What stays ---------------------------------------------------------------
foreach ([
    "INT. HOUSE - DAY #12A#\n" => 'a revision number',
    "INT. STUDIO #4 - DAY\n" => 'a # inside a heading',
    "INT. HOUSE - DAY\n\nThe sign reads #1#\n" => 'a number in action',
    "Title: Draft #2#\n\nNoi waits.\n" => 'a number on the title page',
    "A line.\nINT. HOUSE - DAY #1#\n" => 'a prefix with no blank line above it',
    ".#1#\n" => 'a heading that is only a number',
    "One\r\nTwo\nThree\n" => 'mixed line endings',
] as $text => $what) {
    check($tidy($text) === ['text' => $text, 'scenes' => 0], 'left alone: ' . $what);
}

// --- One passage --------------------------------------------------------------
$two = "INT. A - DAY #1#\n\nHi.\n\nINT. B - DAY #2#\n";
check($tidy($two, 3, 4)['text'] === "INT. A - DAY #1#\n\nHi.\n\nINT. B - DAY\n", 'only the lines asked for are touched');

// --- What a script already carries --------------------------------------------
check($labels($src) === ['scenes' => 3, 'numbered' => 0], 'scenes with no numbers');
check($labels("INT. A - DAY #12A#\n\nINT. B - DAY\n") === ['scenes' => 2, 'numbered' => 1], 'a revision number counts as numbered');
check($labels('') === ['scenes' => 0, 'numbered' => 0], 'an empty script');
