<?php
declare(strict_types=1);

namespace Scriptwriter;

/**
 * Takes the scene numbers a numbered export wrote into a screenplay back out:
 * the inverse of FountainExporter::numbered(), and ComicTidy's counterpart.
 *
 * Only a whole number in Fountain's own form at the end of a scene heading
 * goes ("INT. HOUSE - DAY #1#"). "#12A#" stays, because the export never
 * writes one. Every other byte passes through as it came.
 */
final class FountainTidy
{
    private const NUMBER = '/[ \t]?#\d+#[ \t]*$/';

    /**
     * $from and $to (line numbers, from 0) limit the work to those lines, for
     * a caller that changed one passage.
     *
     * @return array{text: string, scenes: int} the text, and how many numbers went
     */
    public function tidy(string $text, ?int $from = null, ?int $to = null): array
    {
        // Even entries are lines and odd ones the line endings between them,
        // so every ending goes back as it came.
        $parts = preg_split('/(\r\n|\r|\n)/', $text, -1, PREG_SPLIT_DELIM_CAPTURE);
        $scenes = 0;

        foreach ((new FountainExporter())->sceneLines($this->lines($text)) as $i) {
            if ($i < ($from ?? 0) || $i > ($to ?? $i)) {
                continue;
            }
            $bare = (string) preg_replace(self::NUMBER, '', $parts[2 * $i], 1, $hit);
            if ($hit && trim($bare, " \t.") !== '') {
                $parts[2 * $i] = $bare;
                $scenes++;
            }
        }

        return ['text' => implode('', $parts), 'scenes' => $scenes];
    }

    /**
     * What a script already carries, for a caller deciding whether numbers in
     * a new text were typed on purpose or pasted from a numbered export. Any
     * number counts as the writer's own here, "#12A#" included.
     *
     * @return array{scenes: int, numbered: int}
     */
    public function labels(string $text): array
    {
        $lines = $this->lines($text);
        $found = ['scenes' => 0, 'numbered' => 0];
        foreach ((new FountainExporter())->sceneLines($lines) as $i) {
            $found['scenes']++;
            $found['numbered'] += preg_match('/#[^#\s][^#]*#$/', trim($lines[$i]));
        }

        return $found;
    }

    /** @return list<string> */
    private function lines(string $text): array
    {
        return explode("\n", str_replace(["\r\n", "\r"], "\n", $text));
    }
}
