<?php
declare(strict_types=1);

/**
 * The seams between the browser files.
 *
 * paste.js is loaded as a plain script and read through a global, which is
 * what lets it stay dependency-free and testable under Node — but it also
 * means nothing checks that the two files still agree. Extracting the paste
 * formatter out of editor.js broke exactly this: the tests for the formatter
 * all passed, because they call paste.js directly, while the editor's own call
 * site still named a function that had moved and threw on every paste.
 *
 * These are cheap text checks, not behaviour. They only claim the wiring is
 * present, which is the part the other suites structurally cannot see.
 */

$editor = (string) file_get_contents(__DIR__ . '/../public/editor.js');
$index = (string) file_get_contents(__DIR__ . '/../public/index.php');

// The editor reaches the formatter through the global, never by a bare name.
check(str_contains($editor, 'Paste.fromPrinted('), 'editor calls Paste.fromPrinted');
check(substr_count($editor, 'Paste.isScreenplay(') === 1, 'editor asks Paste.isScreenplay when a file opens');
check(str_contains($editor, 'Paste.convert('), 'editor converts a paste of the other kind');
check(preg_match('/(?<!\.)\bfromPrinted\s*\(/', $editor) === 0, 'no bare fromPrinted call left behind');

// And it reads the shared classification primitives from the same place, so
// the rules the tests pin are the rules the live surface uses.
foreach (['isUpper', 'isCharacter', 'TRANSITION_END'] as $shared) {
    check(str_contains($editor, 'Paste.' . $shared), "editor takes {$shared} from Paste");
}

// Load order: the global has to exist before editor.js reads it.
$pasteAt = strpos($index, 'src="paste.js"');
$editorAt = strpos($index, 'src="editor.js"');
check($pasteAt !== false, 'index.php loads paste.js');
check($editorAt !== false && $pasteAt !== false && $pasteAt < $editorAt, 'paste.js loads before editor.js');

// paste.js stays free of the DOM, which is the whole reason Node can run it.
// Comments come out first — this file explains itself by talking about the
// editor, and prose is not a dependency.
$paste = (string) file_get_contents(__DIR__ . '/../public/paste.js');
$code = preg_replace(['#/\*.*?\*/#s', '#//[^\n]*#'], '', $paste) ?? $paste;
check(preg_match('/\b(document|window|navigator)\b/', $code) === 0, 'paste.js touches no DOM');

// The comic look lives in comic.css and loads after style.css, so the comic
// rules keep winning where they did when they were part of it.
$styleAt = strpos($index, 'href="style.css"');
$comicAt = strpos($index, 'href="comic.css"');
check($comicAt !== false, 'index.php loads comic.css');
check($styleAt !== false && $comicAt !== false && $styleAt < $comicAt, 'comic.css loads after style.css');
$comicCss = (string) file_get_contents(__DIR__ . '/../public/comic.css');
check(!str_contains((string) file_get_contents(__DIR__ . '/../public/style.css'), '.beat-label {'), 'style.css no longer carries the comic rules');
check(str_contains($comicCss, ':where(.comic) .beat-label'), 'comic.css carries them, scoped to .comic');

// A spread counts twice in the editor too: editor.js tags the line, and
// style.css bumps cpage a second time on it.
$style = (string) file_get_contents(__DIR__ . '/../public/style.css');
check(str_contains($editor, "' c-spread'"), 'editor tags a spread page line');
check(preg_match('/\.c-spread::after\s*\{[^}]*counter-increment:\s*cpage/', $style) === 1, 'style.css counts a spread twice');

// The editor keeps its own undo history, since it rewrites lines by hand and
// the browser's stack can't follow. Structure only: the behaviour is checked
// by hand in a browser.
check(str_contains($editor, "'historyUndo'") && str_contains($editor, "'historyRedo'"), "the browser's own undo and redo are routed to the editor's");
check(preg_match("/function rebuild\(text\)\s*\{\s*comicMode = false;[^}]*build\(text\);/", $editor) === 1, 'rebuild resets comic mode before building, so headings re-absorb');
check(preg_match('/function markDirty\(\)\s*\{[^}]*settle\(\);/', $editor) === 1, 'every edit settles its undo step in markDirty');
foreach (['enter', 'paste', 'tab', 'level', 'emphasis', 'cue-tab'] as $kind) {
    check(str_contains($editor, "'" . $kind . "'"), "the {$kind} edit records an undo step");
}

// The line being edited shows its marks as text: the editor tags it, and the
// stylesheet swaps the drawn PAGE and PANEL labels for them there.
check(str_contains($editor, "setAttribute('data-live'"), 'editor tags the line being edited');
check(preg_match('/\.c-panel\[data-live\]::before\s*\{\s*content:\s*none/', $style) === 1, 'style.css hides the drawn label on the line being edited');
check(!str_contains($editor, 'Digit3'), 'Alt+3 is gone: a caps NAME: opens a beat on its own');
