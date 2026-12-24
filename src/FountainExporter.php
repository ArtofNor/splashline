<?php
declare(strict_types=1);

namespace Scriptwriter;

/**
 * Writes scene numbers into a screenplay's Fountain.
 *
 * "INT. HOUSE - DAY #1#" is Fountain's own syntax for a numbered scene, so an
 * export carrying them opens correctly in anything else that reads the format.
 * The app computes nothing here the way it computes comic panel numbers — a
 * screenplay's scene numbers simply don't exist until someone asks for them,
 * which is what a production draft does.
 *
 * Like ComicExporter this rewrites by line, never through the token stream:
 * only scene headings are touched and every other byte is passed through as
 * the writer left it. Scene headings are found by the same two rules the
 * parser uses — a forced "." or a known prefix after a blank line — so the
 * export can't number a line the app doesn't consider a scene.
 *
 * A scene the writer already numbered keeps its number and is not recounted,
 * matching how ComicExporter treats a spelled-out panel label.
 */
final class FountainExporter
{
    private const SCENE_PREFIXES = '(INT|EXT|EST|INT\.?\/EXT|I\/E)';

    public function numbered(string $text): string
    {
        $eol = str_contains($text, "\r\n") ? "\r\n" : "\n";
        $lines = explode("\n", str_replace(["\r\n", "\r"], "\n", $text));

        $out = $lines;
        $scene = 1;

        foreach ($this->sceneLines($lines) as $i) {
            $line = $lines[$i];
            $trimmed = trim($line);

            // Already numbered: adopt it, so a hand-numbered scene keeps its
            // place and the ones after it count on from there.
            if (preg_match('/#([^#\s][^#]*)#$/', $trimmed, $m)) {
                $own = Support::labelNumber($m[1]);
                if ($own !== null) {
                    $scene = $own;
                }
                $scene++;
                continue;
            }

            $out[$i] = $line . ' #' . $scene . '#';
            $scene++;
        }

        return implode($eol, $out);
    }

    /**
     * Which lines are scene headings, counted from 0. Public so FountainTidy
     * takes numbers off exactly the lines this class writes them on.
     *
     * Text cut with a boneyard comment is not a scene, so the lines are read
     * with the comments gone, as the parser reads them. A comment that runs
     * over a line break joins the lines around it; what they make together is
     * reported as the last of them.
     *
     * @param list<string> $lines
     * @return list<int>
     */
    public function sceneLines(array $lines): array
    {
        // Each line break inside a comment leaves a "\0" at the start of the
        // line after it, which marks that line as carrying on the last one.
        $text = implode("\n", str_replace("\0", '', $lines));
        $text = preg_replace_callback(
            '#/\*.*?\*/#s',
            static fn (array $m): string => str_repeat("\n\0", substr_count($m[0], "\n")),
            $text
        ) ?? $text;
        $lines = $at = [];
        foreach (explode("\n", $text) as $i => $line) {
            if ($line !== '' && $line[0] === "\0") {
                $lines[count($lines) - 1] .= substr($line, 1);
                $at[count($at) - 1] = $i;
            } else {
                $lines[] = $line;
                $at[] = $i;
            }
        }

        // Everything above the first blank line may be a title page, where a
        // "Draft date: ..." key must never read as a scene.
        $inTitlePage = $this->hasTitlePage($lines);

        $found = [];
        foreach ($lines as $i => $line) {
            $trimmed = trim($line);
            if ($trimmed === '') {
                $inTitlePage = false;
                continue;
            }
            if ($inTitlePage) {
                continue;
            }

            $prevBlank = $i === 0 || trim($lines[$i - 1]) === '';
            if (preg_match('/^\.[^.]/', $trimmed)
                || ($prevBlank && preg_match('/^' . self::SCENE_PREFIXES . '[\. ]/i', $trimmed))) {
                $found[] = $at[$i];
            }
        }

        return $found;
    }

    /**
     * A Fountain title page is a run of "Key: value" lines at the very top,
     * ended by the first blank line. Without this an untitled script's opening
     * scene would still be found, but "Title: INT. THE MIND" would not be
     * mistaken for one.
     *
     * @param list<string> $lines
     */
    private function hasTitlePage(array $lines): bool
    {
        $first = trim($lines[0] ?? '');

        return $first !== '' && preg_match('/^[A-Za-z ]+:/', $first) === 1;
    }
}
