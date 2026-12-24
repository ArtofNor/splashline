<?php
declare(strict_types=1);

namespace Scriptwriter;

/**
 * Fixes a short list of format slips in a comic script's Markdown, and never a
 * word of it.
 *
 *   - A cue split over two lines ("JANIDA:" then an indented line of words)
 *     becomes one line: cue, colon, one tab, the words.
 *   - A page heading, a panel heading or a cue with no blank line above it
 *     gets one. Blank lines are only ever added.
 *   - On request, the page and panel numbers a numbered export wrote in are
 *     taken back out: the inverse of ComicExporter::numbered().
 *
 * Like the exporter, the transform is by line and every other byte passes
 * through as it came. The blank-line rule is "before a heading or a cue" and
 * never "after" anything: a description or a speech can run over several
 * lines, which the parser joins with a space, and a blank line between them
 * would make a paragraph break and change what prints. A blank line before a
 * heading or a cue changes nothing, so for these two rules the parse of the
 * tidied text is the parse of the text that came in.
 *
 * What counts as a cue is ComicParser::isCue(), asked where the parser asks
 * it: inside a panel, after the heading checks. A caps "CONTACT:" on the title
 * page is preamble, and "## CLOSE ON:" is a panel.
 */
final class ComicTidy
{
    /** A page label as the numbered export writes it: "PAGE 3", "PAGES 16–17". */
    private const PAGE_LABEL = '/^PAGES?\s+\d+(?:\s*[–-]\s*\d+)?(?:\s+-\s+(?=\S)|\s*$)/iu';

    /** A panel label, bold as the export writes it or typed plain. */
    private const PANEL_LABEL = '/^(?:\*\*PANELS?\s+\d+:?\*\*:?|PANELS?\s+\d+:)\s*/i';

    /**
     * $from and $to (line numbers, from 0) limit the work to those lines, for
     * a caller that changed one passage and must leave the rest of the file
     * exactly as the writer typed it. The line after $to still gets its blank
     * line when the passage ends hard against it.
     *
     * @return array{text: string, joined: int, blanks: int, pages: int, panels: int}
     */
    public function tidy(
        string $text,
        bool $stripPages = false,
        bool $stripPanels = false,
        ?int $from = null,
        ?int $to = null
    ): array {
        // Every line keeps the ending it came with. A blank line that is added
        // takes the ending of the line above it.
        $parts = preg_split('/(\r\n|\r|\n)/', $text, -1, PREG_SPLIT_DELIM_CAPTURE);
        $lines = $ends = [];
        foreach ($parts as $i => $part) {
            if ($i % 2 === 0) {
                $lines[] = $part;
            } else {
                $ends[] = $part;
            }
        }
        $ends[] = '';
        $parser = new ComicParser();
        $from ??= 0;
        $to ??= count($lines) - 1;

        $out = [];
        $outEnds = [];
        $fixed = ['joined' => 0, 'blanks' => 0, 'pages' => 0, 'panels' => 0];
        $started = false; // Seen a page yet? Panels above one stay preamble.
        $inPanel = false;

        for ($i = 0, $n = count($lines); $i < $n; $i++) {
            $line = $lines[$i];
            $t = trim($line);
            $mine = $i >= $from && $i <= $to;
            $opens = false; // Does this line open a page, a panel or a beat?

            // Order matters: ### before ## before #, as in ComicParser.
            if (preg_match('/^###(?:\s+(.*))?$/', $t, $m)) {
                $opens = $inPanel;
                $cue = $inPanel ? trim($m[1] ?? '') : '';
            } elseif (preg_match('/^##(?:\s+(.*))?$/', $t, $m)) {
                $cue = '';
                if ($started) {
                    $opens = $inPanel = true;
                    if ($stripPanels && $mine) {
                        $body = (string) preg_replace(self::PANEL_LABEL, '', trim($m[1] ?? ''), 1, $hit);
                        if ($hit) {
                            $line = rtrim('## ' . $body);
                            $fixed['panels']++;
                        }
                    }
                }
            } elseif (preg_match('/^#(?:\s+(.*))?$/', $t, $m)) {
                $cue = '';
                $opens = $started = true;
                $inPanel = false;
                if ($stripPages && $mine) {
                    $slug = (string) preg_replace(self::PAGE_LABEL, '', trim($m[1] ?? ''), 1, $hit);
                    if ($hit) {
                        $line = rtrim('# ' . $slug);
                        $fixed['pages']++;
                    }
                }
            } elseif ($t !== '' && $inPanel && $parser->isCue($t)) {
                $opens = true;
                $cue = $t;
            } else {
                $cue = '';
            }

            // A cue with nothing after its colon, and its words indented on
            // the next line.
            if ($mine && $cue !== '' && preg_match('/^[^:]+:$/', $cue) && $i + 1 < $n && $this->isWords($lines[$i + 1], $parser)) {
                $line = rtrim($line) . "\t" . trim($lines[$i + 1]);
                $fixed['joined']++;
                $i++;
            }

            if ($opens && ($mine || $i === $to + 1) && $out !== [] && trim($out[count($out) - 1]) !== '') {
                $out[] = '';
                $outEnds[] = $outEnds[count($outEnds) - 1];
                $fixed['blanks']++;
            }
            $out[] = $line;
            $outEnds[] = $ends[$i];
        }

        $text = '';
        foreach ($out as $i => $line) {
            $text .= $line . $outEnds[$i];
        }

        return ['text' => $text] + $fixed;
    }

    /**
     * What a script already carries, for a caller deciding whether numbers in
     * a new text were typed on purpose or pasted from a numbered export: how
     * many pages it has, how many of them the writer numbered, and how many
     * panels carry a bold PANEL label. A plain "## PANEL 1: desc" is not
     * counted, because the parser reads those words as description.
     *
     * @return array{pages: int, labelledPages: int, labelledPanels: int}
     */
    public function labels(string $text): array
    {
        $found = ['pages' => 0, 'labelledPages' => 0, 'labelledPanels' => 0];
        foreach (explode("\n", str_replace(["\r\n", "\r"], "\n", $text)) as $line) {
            $t = trim($line);
            if (preg_match('/^###(\s|$)/', $t)) {
                continue;
            }
            if (preg_match('/^##\s+\*\*PANELS?\s/i', $t)) {
                $found['labelledPanels'] += $found['pages'] > 0 ? 1 : 0;
            } elseif (preg_match('/^#(?:\s+(.*))?$/', $t, $m) ) {
                $found['pages']++;
                $found['labelledPages'] += Support::pageLabelNumber(trim($m[1] ?? '')) !== null ? 1 : 0;
            }
        }

        return $found;
    }

    /** An indented line of plain words: not a heading, a cue or a [note]. */
    private function isWords(string $line, ComicParser $parser): bool
    {
        $t = trim($line);

        return $t !== ''
            && ($line[0] === "\t" || $line[0] === ' ')
            && $t[0] !== '#'
            && !preg_match('/^\[.*\]$/', $t)
            && !$parser->isCue($t);
    }
}
