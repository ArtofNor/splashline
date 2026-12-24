<?php
declare(strict_types=1);

use Scriptwriter\ComicExporter;
use Scriptwriter\ComicParser;
use Scriptwriter\ComicTidy;

$tidy = fn (string $src, bool ...$strip): array => (new ComicTidy())->tidy($src, ...$strip);
$parse = function (string $src): array {
    $tree = (new ComicParser())->parse($src);
    // A joined cue loses the space the parser put before its carried-over
    // words; nothing else may differ.
    array_walk_recursive($tree, function (&$v): void {
        $v = is_string($v) ? trim($v) : $v;
    });
    return $tree;
};
/** The words of a script: everything but the marks and the white space. */
$words = fn (string $src): string => (string) preg_replace('/[\s#]+/', ' ', $src);

// --- A cue split over two lines -----------------------------------------------
$src = "# A\n\n## She waits.\n\nJANIDA:\n\tGo home, Lil' Bug.\n";
$out = $tidy($src);
check(str_contains($out['text'], "JANIDA:\tGo home, Lil' Bug.\n"), 'a split cue is joined with one tab');
check($out['joined'] === 1, 'the join is counted');
check($parse($out['text']) === $parse($src), 'a joined cue parses as it did');

$src = "# A\n\n## x\n\nBO (WHISPER):\n    Quiet.\n";
check(str_contains($tidy($src)['text'], "BO (WHISPER):\tQuiet."), 'a cue with a caps note is joined, spaces or tab');

$src = "# A\n\n## x\n\n### NOI:\n\tSorry!\n";
check(str_contains($tidy($src)['text'], "### NOI:\tSorry!"), 'the long form is joined the same way');

$src = "# A\n\n## x\n\nNOI:\tSorry!\n\tI mean it.\n";
check($tidy($src)['text'] === $src, 'a cue that has its words is left alone');

// Where a caps line with a colon is not a cue, nothing is joined.
$src = "CONTACT:\n\tnoi@example.com\n\n# A\n\n## CLOSE ON:\n\tthe key.\n\nOn a shelf:\n\ta jar.\n";
$out = $tidy($src);
check($out['text'] === $src && $out['joined'] === 0, 'title page, panel heading and lowercase lines are not cues');

$src = "# A\n\n## x\n\nNOI:\n\tMAI:\tWhat?\n";
check($tidy($src)['joined'] === 0, 'an indented cue is its own beat, not the words of the one above');
check($parse($tidy($src)['text']) === $parse($src), 'and it parses as it did');

$src = "# A\n\n## x\n\nNOI:\n\n\tSorry!\n";
check($tidy($src)['text'] === $src, 'a blank line between a cue and its words is left alone');

check($tidy("# A\n\n## x\n\nKEO:\t(small)\tHa.\n")['text'] === "# A\n\n## x\n\nKEO:\t(small)\tHa.\n", 'tabs inside dialogue stay');

// --- Missing blank lines ------------------------------------------------------
$src = "# A\n## The bus pulls up.\n## The doors open.\nNOI:\tHi.\nMAI:\tHi.\n# B\n## x\n";
$out = $tidy($src);
check($out['text'] === "# A\n\n## The bus pulls up.\n\n## The doors open.\n\nNOI:\tHi.\n\nMAI:\tHi.\n\n# B\n\n## x\n", 'a blank line before every heading and cue');
check($out['blanks'] === 6, 'the blank lines are counted');
check($parse($out['text']) === $parse($src), 'added blank lines change nothing that prints');

// A description or a speech that runs on must not gain a paragraph break.
$src = "# A\n\n## She stops\nat the door.\n\nNOI:\tSorry.\nI mean it.\n[beat]\n";
check($tidy($src)['text'] === $src, 'no blank line inside a description or a speech');

$src = "# A\n\n\n## x\n\n\n\nNOI:\tHi.\n";
check($tidy($src)['text'] === $src, 'blank lines already there are all kept');

check($tidy("## loose\n## panels\n# A\n")['text'] === "## loose\n## panels\n\n# A\n", 'panels above the first page are preamble');
check($tidy("# A\n")['text'] === "# A\n", 'nothing goes above the first line');

// --- Numbers pasted in from a numbered export ---------------------------------
$bare = "# EXT. MARKET - NIGHT\n\n## She runs.\n\nNOI:\tGo!\n\n##\n\n#\n\n## Quiet.\n\n# EXT. CANAL - NIGHT [SPREAD]\n\n## Wide.\n";
$numbered = (new ComicExporter())->numbered($bare);
$out = $tidy($numbered, true, true);
check($out['text'] === $bare, 'stripping undoes the numbered export exactly');
check($out['pages'] === 3 && $out['panels'] === 4, 'stripped labels are counted');
check(str_contains($numbered, '# PAGES 3–4 - EXT. CANAL - NIGHT [SPREAD]'), 'the fixture has a spread heading');
check((new ComicExporter())->numbered($out['text']) === $numbered, 'the numbered read is the same afterwards');

check($tidy($numbered)['text'] === $numbered, 'labels stay unless stripping is asked for');
check($tidy($numbered, true, false)['panels'] === 0, 'pages and panels are stripped separately');
check($tidy("# A\n\n## PANEL 2: She runs.\n", false, true)['text'] === "# A\n\n## She runs.\n", 'a plain panel label is stripped too');
check($tidy("# PAGE THREE: THE CHASE\n\n## **PANEL 2A:** insert.\n", true, true)['text'] === "# PAGE THREE: THE CHASE\n\n## **PANEL 2A:** insert.\n", "a writer's own kind of label is not the export's, and stays");
check($tidy("# A\n\n## x\n\nNOI:\tPAGE 3 - go.\n", true, true)['text'] === "# A\n\n## x\n\nNOI:\tPAGE 3 - go.\n", 'only headings are stripped');

$has = (new ComicTidy())->labels($numbered);
check($has === ['pages' => 3, 'labelledPages' => 3, 'labelledPanels' => 4], 'labels() counts what a script carries');
check((new ComicTidy())->labels($bare) === ['pages' => 3, 'labelledPages' => 0, 'labelledPanels' => 0], 'a bare script carries none');
check((new ComicTidy())->labels("# A\n\n## PANEL 1: x\n")['labelledPanels'] === 0, 'a plain PANEL is description, not a label');

// --- One passage only ---------------------------------------------------------
$src = "# A\n## old one\nNOI:\n\told split\n## new one\nMAI:\n\tnew split\n## old two\nKEO:\n\told again\n";
$out = (new ComicTidy())->tidy($src, false, false, 4, 6);
check($out['text'] === "# A\n## old one\nNOI:\n\told split\n\n## new one\n\nMAI:\tnew split\n\n## old two\nKEO:\n\told again\n", 'only the lines given are tidied, and the seam after them');
check($out['joined'] === 1 && $out['blanks'] === 3, 'and only those fixes are counted');

// --- The whole thing ----------------------------------------------------------
$fixtures = [
    "# A\n## one\nNOI:\n\tHi.\nMAI (OFF):\n  Hello.\n## two\nruns on\nSFX:\tBANG\n",
    "Title: X\nCONTACT:\n\tme\n\n# PAGE 1 - A\n## **PANEL 1:** one\nNOI:\n\tHi.\n# PAGES 2–3 - B [SPREAD]\n## **PANEL 1:**\n",
    "# A\r\n## one\r\nNOI:\r\n\tHi.\r\n",
];
foreach ($fixtures as $n => $src) {
    $once = $tidy($src);
    $twice = $tidy($once['text']);
    check($twice['text'] === $once['text'] && $twice['joined'] + $twice['blanks'] === 0, "fixture {$n}: a second pass changes nothing");
    check($words($once['text']) === $words($src), "fixture {$n}: the words are the words that came in");
    check($parse($once['text']) === $parse($src), "fixture {$n}: it parses as it did");
}
check(str_contains($tidy($fixtures[2])['text'], "\r\n\r\n## one\r\n\r\nNOI:\tHi.\r\n"), 'line endings stay as they came');
check(!str_contains(str_replace("\r\n", '', $tidy($fixtures[2])['text']), "\n"), 'and no bare line feed is added');
$mixed = "# A\n\n## x\n\nNOI:\r\n\tHi.\r\nMAI:\tOh.\n";
check((new ComicTidy())->tidy($mixed, false, false, 4, 5)['text'] === "# A\n\n## x\n\nNOI:\tHi.\r\n\r\nMAI:\tOh.\n", 'in a mixed file every line keeps its own ending');
check((new ComicTidy())->tidy("# A\n\n## x\r\n")['text'] === "# A\n\n## x\r\n", 'and a tidy mixed file is left alone');

$sample = (string) file_get_contents(__DIR__ . '/../scripts/comic-sample.md');
$out = $tidy($sample);
check($out['text'] === $sample, 'the comic sample passes through unchanged');

// --- The examples the paste tidy in public/paste.js has to agree with ----------
$examples = json_decode((string) file_get_contents(__DIR__ . '/tidy-examples.json'), true);
check(is_array($examples) && $examples !== [], 'the shared examples load');
foreach ($examples as $e) {
    check($tidy($e['in'])['text'] === $e['out'], "shared example: {$e['name']}");
}
