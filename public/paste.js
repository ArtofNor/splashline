/*
 * Turning a printed script back into a script.
 *
 * A script copied out of a PDF arrives still wearing the page it was printed
 * on: every element indented to its margin, paragraphs broken wherever the
 * page ran out, and the running furniture — page numbers, CONTINUED, (MORE) —
 * sitting in the text as though someone wrote it. The margins the parser
 * already ignores. The rest it cannot: a broken paragraph is several action
 * lines that will never reflow, and the furniture is action that was never
 * written.
 *
 * fromPrinted() puts the words back into the shape they were in before they
 * were printed. It is the editor's paste handler that calls it, but it is
 * plain text in and plain text out with no DOM anywhere in it, which is what
 * lets tests/paste.test.js run the whole thing under Node.
 *
 * tidyComic() is the comic side: it fixes the format slips a script picks up
 * on its way through a chat window.
 *
 * It also owns the four classification primitives editor.js shares with it —
 * isUpper, isCharacter, isCue and TRANSITION_END — so that the rules with
 * tests are the rules the live surface uses.
 */
var Paste = (function () {
  'use strict';

  function isUpper(s) {
    return /[A-Za-z]/.test(s) && !/[a-z]/.test(s);
  }

  function isCharacter(t) {
    if (t.charAt(0) === '@') return true;
    if (!/[A-Za-z]/.test(t)) return false;
    var core = t.replace(/\(.*?\)/g, '').replace(/[\^ ]+$/, '');
    return isUpper(core);
  }

  // What ends an unforced transition — mirrors TRANSITION_END in
  // FountainParser. Fountain's own "TO:" misses the transitions that end a
  // scene on nothing (CUT TO BLACK:, FADE OUT.), which are transitions by
  // every other measure and are read as such here too.
  var TRANSITION_END = /(TO:|TO BLACK[.:]?|FADE OUT[.:]?)$/;

  /*
   * A script copied out of a PDF arrives still wearing the page it was printed
   * on: every element indented to its margin, paragraphs broken wherever the
   * page ran out, and the running furniture — page numbers, CONTINUED, (MORE)
   * — sitting in the text as though someone wrote it. The margins the parser
   * already ignores. The rest it cannot: a broken paragraph is several action
   * lines that will never reflow, and the furniture is action that was never
   * written. This puts the words back into the shape they were in before they
   * were printed, so a paste lands as a script instead of as its photograph.
   */

  // Lines the printer added and the writer never wrote.
  var FURNITURE = [
    /^\d{1,4}[.:]?$/,                                     // a page number alone
    /^\d{1,4}\.?\s+\(?CONTINUED\)?[.:]?(\s*\(\d+\))?$/i,  // and one sharing its line
    /^\(?\s*CONTINUED\s*\)?[.:]?(\s*\(\d+\))?$/i,
    /^\(\s*MORE\s*\)$/i,
    /^PAGE\s+\d+(\s+OF\s+\d+)?$/i
  ];

  function isFurniture(t) {
    for (var i = 0; i < FURNITURE.length; i++) {
      if (FURNITURE[i].test(t)) return true;
    }
    return false;
  }

  /**
   * The header a printer repeats above every page, "MY FILM - DRAFT 4/09/25 12."
   * It says the same words each time with the next page's number after them, a
   * page's worth of lines apart. FAN 1, FAN 2 and FAN 3 count up too, so one
   * without a period after its number has to be longer than a name. A line of
   * capitals with a date and a page number is proof enough on its own; one in
   * lower case may be somebody speaking, so it has to come round again.
   */
  var HEADER = /^(.*\S)\s+(\d{1,4})([.:]?)$/;
  var DATED = /\b\d{1,4}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/;

  function runningHeaders(lines) {
    var stems = [];
    var seen = Object.create(null);
    var out = Object.create(null);
    for (var i = 0; i < lines.length; i++) {
      var m = HEADER.exec(lines[i].trim());
      if (!m) continue;
      if (m[3] === '.' && DATED.test(m[1]) && isUpper(m[1])) { out[i] = true; if (stems.indexOf(m[1]) < 0) stems.push(m[1]); continue; }
      if (m[3] === '' && m[1].split(/\s+/).length < 4) continue;
      (seen[m[1]] = seen[m[1]] || []).push({ at: i, page: +m[2] });
    }
    Object.keys(seen).forEach(function (stem) {
      var all = seen[stem];
      if (all.length < (DATED.test(stem) ? 2 : 3)) return;
      for (var i = 1; i < all.length; i++) {
        var pages = all[i].page - all[i - 1].page;
        if (pages < 1 || all[i].at - all[i - 1].at < pages * 15) return;
      }
      all.forEach(function (h) { out[h.at] = true; });
      stems.push(stem);
    });
    return { at: out, stems: stems };
  }

  /**
   * Whether this text came off a printed page rather than out of an editor.
   * The test is deliberately hard to pass: text that is already a script has
   * to come through untouched, because rejoining lines there would destroy
   * breaks the writer put in on purpose. Only margins or furniture — neither
   * of which anyone types — are taken as proof.
   */
  function looksPrinted(lines) {
    var indented = 0;
    var blanks = 0;
    var filled = 0;
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (t === '') { blanks++; continue; }
      filled++;
      if (isFurniture(t)) return true;
      if (/^ {4,}/.test(lines[i])) indented++;
    }
    if (indented >= 3) return true;
    // A written script cannot go without blank lines — they are what separates
    // a cue from the speech above it, and Fountain reads nothing without them.
    // A long run of lines with almost none is a page whose extractor dropped
    // them, which is the one case where text this bare is safe to reshape.
    return filled >= 8 && blanks * 8 < filled;
  }

  /** A line that names itself, and so ends the paragraph running into it. */
  function standsAlone(t) {
    return /^(int|ext|est|int\.?\/ext|i\/e)[. ]/i.test(t)
      || (isUpper(t) && TRANSITION_END.test(t))
      || /^[.>!~#=]/.test(t);
  }

  function isParen(t) {
    return /^\(.*\)$/.test(t);
  }

  /** Two halves of a broken line. One broken at a hyphen had no space there. */
  function sew(a, b) {
    return a + (/[A-Za-z]-$/.test(a) ? '' : ' ') + b;
  }

  /** Join the lines a page width broke, leaving the ones that are their own. */
  function unwrap(block, keep) {
    var out = [];
    var run = [];
    for (var i = 0; i < block.length; i++) {
      if (keep(block[i])) {
        if (run.length) { out.push(run.reduce(sew)); run = []; }
        out.push(block[i]);
      } else {
        run.push(block[i]);
      }
    }
    if (run.length) out.push(run.reduce(sew));
    return out;
  }

  /**
   * One block of consecutive non-blank lines, put back into paragraphs. A cue
   * opens a speech, where the cue and its parentheticals stand alone and the
   * lines between them are one speech; anything else is action.
   */
  function reflow(block, speech) {
    if (block.length > 1 && isCharacter(block[0])) {
      var said = block.slice(1);
      // A song's lines are broken where the writer broke them, so they stay.
      var song = said.some(function (l, i) {
        return i > 0 && !isParen(l) && !isParen(said[i - 1]) && !FULL_STOP.test(said[i - 1])
          && hadRoom(said[i - 1], l, speech);
      });
      if (!song) return [block[0]].concat(unwrap(said, isParen));
      return said.reduce(function (out, l, i) {
        // Only a full line running on in lower case was broken by the page.
        if (i > 0 && /^[a-z]/.test(l) && !isParen(said[i - 1]) && !hadRoom(said[i - 1], l, speech)) {
          out[out.length - 1] = sew(out[out.length - 1], l);
        } else out.push(l);
        return out;
      }, [block[0]]);
    }
    return unwrap(block, standsAlone);
  }

  /*
   * Some extractors keep the page's line breaks but drop every blank line
   * between elements. What comes out has no block structure left at all — one
   * unbroken run of lines — which Fountain cannot read (a cue is only a cue
   * with a blank line above it) and neither can the shaping above, which finds
   * the end of a block by looking for the blank line after it.
   *
   * The breaks have to be put back from the lines themselves. A scene heading,
   * a transition and a character cue each say outright what they are, so each
   * one starts a block. Dialogue is what follows a cue, and it gives out at
   * the width its column wraps to: a line wider than that was set in the
   * action column, so the speech ended above it.
   *
   * Where an uppercase line turns out not to be a cue — a shot like "OVER SONY
   * LOGO:" — the break in front of it is still right. It ends up isolated, and
   * an isolated line is action by Fountain's own rule, which is what it is.
   */
  var DIALOGUE_COLUMN = 45;

  // Action names its subject in capitals as it comes in — "EXPLOSIONS from the
  // Tower Bridge", "A DISTORTED SOUND VORTEX, then--". Dialogue doesn't open
  // that way, so this ends a speech that is too narrow to end by width.
  var CAPS_HEAD = /^(?:[A-Z][A-Z0-9'’.-]*\s+)*[A-Z][A-Z0-9'’.-]{2,}\b/;

  // A line stopping mid-sentence is finished by the line under it, whatever
  // case that one is in. Without this the "FAR FROM HOME." ending a paragraph
  // reads as a cue and cuts the paragraph in half.
  var ENDS_CLEAN = /[.!?:;)\]"'—’”-]$/;

  // What a finished sentence ends on. Stricter than ENDS_CLEAN: a line left
  // hanging on a comma or a dash is still going.
  var FULL_STOP = /[.!?\u2026]["'\u2019\u201d)]*$/;

  /**
   * How wide a column was set, from the lines that filled it: nearly the widest
   * of them, so that one misread line can't stretch it. 0 when there are too
   * few to tell.
   */
  function columnOf(widths) {
    if (widths.length < 12) return 0;
    widths.sort(function (a, b) { return a - b; });
    return widths[Math.floor((widths.length - 1) * 0.95)];
  }

  /**
   * Whether a line stopped short on purpose: its sentence is over, and the next
   * word would have fitted after it. A page only breaks a line that is full, so
   * what comes next is a new paragraph, or the end of the speech.
   */
  function stoppedShort(line, next, column) {
    return hadRoom(line, next, column) && FULL_STOP.test(line);
  }

  function hadRoom(line, next, column) {
    return column > 0 && line.length + 1 + next.split(' ')[0].length <= column - 2;
  }

  /** The dialogue column's width, from the first line of every speech. */
  function speechColumn(kept) {
    var spoken = [];
    for (var n = 1; n < kept.length; n++) {
      if (isCharacter(kept[n - 1]) && !opensBody(kept[n - 1])
        && !isCharacter(kept[n]) && !isParen(kept[n])
        && kept[n].length <= DIALOGUE_COLUMN) spoken.push(kept[n].length);
    }
    return columnOf(spoken);
  }

  function restoreBreaks(kept, speech) {
    speech = speech || 0;
    var verse = false; // A speech broken mid-sentence with room to spare is a song.
    var action = columnOf(kept.map(function (l) { return l.length; })
      .filter(function (w) { return w > DIALOGUE_COLUMN; }));
    var widest = speech ? Math.min(speech + 3, DIALOGUE_COLUMN) : DIALOGUE_COLUMN;

    var out = [];
    var inDialogue = false;
    for (var i = 0; i < kept.length; i++) {
      var t = kept[i];
      var cue = isCharacter(t) && !opensBody(t)
        && (i === 0 || ENDS_CLEAN.test(kept[i - 1]));
      var opens = cue || opensBody(t) || (isUpper(t) && TRANSITION_END.test(t));
      // A speech ends at a line too wide for its column, or at one that opens
      // in capitals the way action does. A parenthetical belongs to the speech
      // however short it is.
      // The first line under a cue is its speech, even one that is shouted.
      var under = inDialogue && !isParen(kept[i - 1]) && !isCharacter(kept[i - 1]);
      if (cue) verse = false;
      else if (under && !isParen(t) && t.length <= widest && !FULL_STOP.test(kept[i - 1])
        && hadRoom(kept[i - 1], t, speech)) verse = true;
      var leaves = inDialogue && !isParen(t)
        && (t.length > widest || (under && CAPS_HEAD.test(t) && ENDS_CLEAN.test(kept[i - 1]))
          || (under && !verse && stoppedShort(kept[i - 1], t, speech)));
      var turns = i > 0 && !inDialogue && !opensBody(kept[i - 1])
        && stoppedShort(kept[i - 1], t, action);
      if ((opens || leaves || turns) && out.length > 0 && out[out.length - 1] !== '') {
        out.push('');
      }
      out.push(t);
      inDialogue = cue || (!opens && !leaves && inDialogue);
    }
    return out;
  }

  /** Where the script proper starts, and so where the title page stops. */
  function opensBody(t) {
    return /^(int|ext|est|int\.?\/ext|i\/e)[. ]/i.test(t)
      || /^\.[^.]/.test(t)
      || /^FADE IN[:.]?$/i.test(t);
  }

  // The line a printed title page puts between the title and the writers.
  var CREDIT = /^((written|screenplay|story|teleplay|adapted|created)\s+by|by):?$/i;
  // The same credit with the writer on its line, "by A. N. Author". Every word
  // of a name has a capital, which "by the river" and "by Mara's car" don't.
  var CREDITED = /^((?:(?:written|screenplay|story|teleplay|adapted|created)\s+)?by):?\s+(\S.*)$/i;
  var NAMES = /^[A-Z\u00c0-\u00de]\S*(\s+(&|and|de|da|del|di|la|van|von|der|bin|[A-Z\u00c0-\u00de]\S*))*$/;
  // What opens an act or a sequence, which is part of the script and not its name.
  var OPENER = /^(COLD OPEN(ING)?|TEASER|TAG|PROLOGUE|EPILOGUE|MONTAGE|(OVER )?BLACK|BLACK SCREEN|OPENING (CREDITS|TITLES|IMAGE|SEQUENCE)|(ACT|PART|CHAPTER|EPISODE|SEQUENCE|SCENE|REEL) (\d+|[IVX]+|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN)(\W.*)?)$/;
  // A draft line names a draft or is a date; anything else down there is a way
  // of reaching the writer.
  var DRAFT = /\bdrafts?\b|\brevis(ed|ion)\b|^\w+ \d{1,2},? \d{4}$|^\d{4}-\d{2}-\d{2}$/i;

  /** One Fountain title key, with its extra values as indented continuations. */
  function titleKey(name, vals) {
    if (vals.length === 0) return [];
    return [name + ': ' + vals[0]].concat(vals.slice(1).map(function (v) {
      return '   ' + v;
    }));
  }

  /**
   * The one title page with no credit on it: a line of capitals with nothing
   * under it but the first scene, or a draft line. A cue always has words
   * under it, and a shot or a transition ends in a mark.
   */
  function loneTitle(lines) {
    return lines.length > 0 && isUpper(lines[0]) && !/[.:!?)-]$/.test(lines[0]) && !OPENER.test(lines[0])
      && lines.slice(1).every(function (l) { return DRAFT.test(l); });
  }

  /**
   * A printed title page turned into the Fountain keys that produce one.
   *
   * The credit — "Written by", "Screenplay by", a bare "by" — is the hinge:
   * the title is above it and the writers are below, which is the whole layout
   * of a title page and the only part of it that is reliably worded. Without
   * that line there is nothing to read the page by, so nothing is claimed and
   * the lines are left as they were found.
   */
  function titlePage(region, top) {
    var lines = [];
    for (var i = 0; i < region.length; i++) {
      if (region[i] === '') continue;
      var by = top && lines.length > 0 && !/\.$/.test(lines[lines.length - 1]) && CREDITED.exec(region[i]);
      if (by && NAMES.test(by[2])) lines.push(by[1], by[2]);
      else lines.push(region[i]);
    }
    var c = -1;
    for (var j = 0; j < lines.length; j++) {
      if (CREDIT.test(lines[j])) { c = j; break; }
    }
    if (c < 1 && top && loneTitle(lines)) {
      return { title: lines.slice(0, 1), lines: titleKey('Title', lines.slice(0, 1)).concat(titleKey('Draft date', lines.slice(1, 2))) };
    }
    if (c < 0) return null;

    // Below the writers sits the draft and the contact, in either order and
    // under no fixed heading. The first line that reads as a date or a draft
    // ends the writers; everything past it is the footer.
    var title = lines.slice(0, c);
    var authors = [];
    var footer = [];
    for (var k = c + 1; k < lines.length; k++) {
      // The header above page two repeats the title. It belongs to the page
      // it was printed on, not to the writers underneath the credit.
      if (title.indexOf(lines[k]) >= 0) continue;
      if (footer.length === 0 && !DRAFT.test(lines[k])) authors.push(lines[k]);
      else footer.push(lines[k]);
    }
    var dates = footer.filter(function (l) { return DRAFT.test(l); });
    var contact = footer.filter(function (l) { return !DRAFT.test(l); });

    return {
      title: title,
      lines: titleKey('Title', title)
        .concat(titleKey('Credit', [lines[c]]))
        .concat(titleKey('Author', authors))
        .concat(titleKey('Draft date', dates.slice(0, 1)))
        .concat(titleKey('Contact', contact))
    };
  }

  /**
   * A PDF hands over its margins in whatever its producer encoded them as:
   * ordinary spaces, non-breaking spaces, thin or figure spaces, or tabs. All
   * of it is the printed margin, and the margin is the evidence the text was
   * printed — so it is levelled to plain spaces before anything reads it.
   */
  function levelSpaces(text) {
    return text.replace(/\r\n?/g, '\n')
      .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
      .replace(/\t/g, '    ');
  }

  /**
   * A script typed in a word processor keeps every line it came with. Only its
   * title page is turned into keys, since a title is nothing to Fountain
   * without them.
   */
  function titled(text) {
    var lines = levelSpaces(text).split('\n');
    var body = 0;
    while (body < lines.length && !opensBody(lines[body].trim())) body++;
    var top = lines.slice(0, body).map(function (l) { return l.trim(); });
    // A page of prose above the first scene isn't a title page.
    if (body === lines.length || top.filter(Boolean).length > 12) return text;
    if (/^[A-Za-z][\w ]*:\s/.test(top.filter(Boolean)[0] || '')) return text;
    var page = titlePage(top, true);
    return page ? page.lines.join('\n') + '\n\n' + lines.slice(body).join('\n') : text;
  }

  /** `top` says the paste lands at the very start of a script, where a title can be. */
  function fromPrinted(text, top) {
    var lines = levelSpaces(text).split('\n');
    // Text that was written rather than printed goes back exactly as it came,
    // levelling included — the guard promises the paste is untouched. So does
    // a comic script, whose "#" pages no printer leaves behind.
    if (/^#{1,3}(\s|$)/m.test(text) || !looksPrinted(lines)) {
      return top && !/^#{1,3}(\s|$)/m.test(text) ? titled(text) : text;
    }
    var headers = runningHeaders(lines);

    // Drop the margins and the furniture, and close the gap the furniture
    // leaves so the blocks stay exactly one blank line apart.
    var kept = [];
    for (var i = 0; i < lines.length; i++) {
      // A running header carries its page number out at the right margin,
      // three or more spaces clear of whatever it shares the line with.
      // Taking the number off leaves the rest to be judged on its own: a
      // scene heading keeps its slug, and a CONTINUED: that was sharing the
      // line becomes furniture the same as one standing alone.
      var t = lines[i].trim().replace(/\s{3,}\d{1,4}[.:]?$/, '');
      if (headers.at[i]) continue;
      // Some extractors lose the number and run the header into the next line.
      for (var h = 0; h < headers.stems.length; h++) {
        if (t.indexOf(headers.stems[h] + ' ') === 0) t = t.slice(headers.stems[h].length + 1).trim();
      }
      if (isFurniture(t)) continue;
      if (t === '' && kept[kept.length - 1] === '') continue;
      kept.push(t);
    }

    // With the blank lines gone there is nothing left to mark where one block
    // ends, so they are put back before anything tries to read blocks.
    var blanks = 0;
    for (var z = 0; z < kept.length; z++) {
      if (kept[z] === '') blanks++;
    }
    var speech = 0;
    if (blanks * 8 < kept.length - blanks) {
      speech = speechColumn(kept);
      kept = restoreBreaks(kept, speech);
    }

    // A blank at the head has to survive, because it is the one separating the
    // paste from whatever the caret was sitting under. Losing it lands the
    // first scene heading against the line above, where it reads as action.
    var lead = kept[0] === '' ? '\n' : '';

    // Everything above the first scene heading is the title page, and none of
    // it is prose. Left in the body it reads as dialogue — a title is an
    // uppercase line with more lines under it, which is also exactly what a
    // character cue is — so it is taken out before any block is shaped.
    var body = 0;
    while (body < kept.length && !opensBody(kept[body])) body++;
    // A title page sits above the first scene heading — but so does a scene
    // pasted from the middle of a script, where those lines are dialogue and
    // must still be reshaped. The credit line is what tells them apart, so
    // without one there is no title page and every line is script.
    var page = titlePage(kept.slice(0, body), top && body < kept.length);
    var head = [];
    if (!page) {
      body = 0;
    } else {
      head = page.lines;
      lead = '';   // A title page only parses as one from the very first line.
      // That same header repeats above every page after the first. Knowing the
      // title is what makes the repeats recognisable as furniture.
      for (var f = body; f < kept.length; f++) {
        if (page.title.indexOf(kept[f]) >= 0) kept[f] = '';
      }
    }

    var blocks = [];
    for (var a = body; a < kept.length; a++) {
      if (kept[a] === '') continue;
      var b = a;
      while (b < kept.length && kept[b] !== '') b++;
      blocks.push(reflow(kept.slice(a, b), speech));
      a = b;
    }
    if (head.length) blocks.unshift(head);

    // A speech the page break split comes back as a second cue marked
    // (CONT'D). It is one speech — the printer divided it, not the writer —
    // so it is sewn back onto the line the break interrupted.
    var out = [];
    for (var k = 0; k < blocks.length; k++) {
      var blk = blocks[k];
      var prev = out[out.length - 1];
      var m = /^(.*?)\s*\(\s*CONT['\u2019]?D\s*\)$/i.exec(blk[0]);
      if (m && blk.length > 1 && prev && prev.length > 1
        && isCharacter(prev[0]) && prev[0] === m[1].trim()) {
        var tail = prev[prev.length - 1];
        if (isParen(tail) || isParen(blk[1])) prev.push(blk[1]);
        else prev[prev.length - 1] = sew(tail, blk[1]);
        for (var q = 2; q < blk.length; q++) prev.push(blk[q]);
        continue;
      }
      out.push(blk);
    }

    return lead + out.map(function (blk) { return blk.join('\n'); }).join('\n\n');
  }

  /*
   * Tidying a comic script as it is pasted. The first two rules are
   * ComicTidy's, and tests/tidy-examples.json holds both copies to the same
   * answers. The other two are for what a chat window adds around a script:
   *
   *   - A cue split from its indented words is joined to them with one tab.
   *   - A heading or a cue with no blank line above it gets one.
   *   - A bold cue ("**NOI:** Sorry!") loses its asterisks, which the parser
   *     would otherwise print as part of the name and the line.
   *   - A code fence on the paste's first or last line goes.
   *
   * Marks and white space change, never a word. Page and panel numbers stay:
   * a person may have typed them on purpose.
   */

  // A bare cue opens a beat without the ###, mirroring isCue() in
  // ComicParser. Caps is what keeps prose out ("The convention: ..."), and
  // panel-type keywords end in a period rather than a colon, so SPLASH. and
  // BIG PANEL. are unaffected.
  function isCue(t) {
    var m = /^([^:\n]{1,40}):/.exec(t);
    return !!m && isUpper(m[1]);
  }

  /**
   * Whether a whole text is plainly a screenplay, whatever its file is called:
   * a scene heading, and more names standing alone over their words than names
   * with a colon. Anything marked as a comic page or panel is not one; a lone
   * "#" with a name after it may be a screenplay's own section. Mirrors
   * Support::isScreenplay(); tests/screenplay-examples.json holds both to the
   * same answers.
   */
  function isScreenplay(text) {
    if (/^#{2,3}(\s|$)|^#[ \t]*$|^#\s+(INT|EXT|EST|I\/E)[.\s]/m.test(text)
      || /^\W*(PAGE|PANEL)\b/m.test(text)) return false;
    if (!/^\s*(INT|EXT|EST|INT\.?\/EXT|I\/E)[. ]/m.test(text)) return false;
    var alone = (text.match(/^[ \t]*[A-Z][A-Z0-9 .'\u2019\/&#-]{1,38}(\([^)\n]*\))?[ \t]*\r?\n[ \t]*\S/gm) || [])
      .filter(function (l) { return !/^\s*(INT|EXT|EST|I\/E)\b/.test(l); }).length;
    var tagged = (text.match(/^[ \t]*[A-Z][A-Z0-9 .'\u2019()-]{0,38}:[ \t]*\S/gm) || []).length;
    return alone >= 2 && alone > tagged;
  }

  var FENCE = /^`{3,}[\w-]*$/;
  var BOLD_CUE = /^\*\*([^*:]+)(?::\*\*|\*\*:)\s*(.*)$/;

  /** A bold cue without its asterisks, or the text as it came. */
  function plainCue(t) {
    var m = BOLD_CUE.exec(t);
    // "**PANEL 1:**" that lost its ## is a heading, not someone speaking.
    if (!m || !isCue(m[1] + ':') || /^(PAGE|PANEL)S?\b/.test(m[1].trim())) return t;
    return m[1].trim() + ':' + (m[2] === '' ? '' : '\t' + m[2]);
  }

  /** An indented line of plain words: not a heading, a cue or a [note]. */
  function isWords(line) {
    var t = line.trim();
    return t !== '' && /^[\t ]/.test(line) && t.charAt(0) !== '#'
      && !/^\[.*\]$/.test(t) && !isCue(t);
  }

  /**
   * Tidy lines `from` to `to` of a whole script, counted from 0. The script
   * around them is read, because a cue is only a cue inside a panel, and is
   * never changed: the one thing added outside is the blank line that a
   * heading or cue straight after the paste needs. `last` is where line `to`
   * ended up, so the caret can be put back.
   *
   * `before` and `after` count the characters that were already on the first
   * and last lines, for a paste that landed inside a line. A first line that
   * opens with the writer's own text is theirs, and only a fence leaves it.
   */
  function tidyComic(text, from, to, before, after) {
    var lines = text.split('\n');
    if (from === undefined) from = 0;
    if (to === undefined) to = lines.length - 1;
    var fixed = { joined: 0, blanks: 0, bold: 0, fences: 0 };

    var own = lines[from].slice(0, before || 0);
    if (own.trim() !== '') {
      if (FENCE.test(lines[from].slice(own.length).trim())) {
        lines[from] = own;
        fixed.fences++;
      }
      from++;
    }
    var cut = lines[to].length - (after || 0);
    if (after && FENCE.test(lines[to].slice(0, cut).trim())) {
      lines[to] = lines[to].slice(cut);
      fixed.fences++;
    }

    // The first and last lines that say anything are the only ones a fence
    // is taken from.
    var first = from;
    var end = to;
    while (first < to && lines[first].trim() === '') first++;
    while (end > from && lines[end].trim() === '') end--;

    var out = [];
    var last = 0;
    var started = false; // Seen a page yet? Panels above one stay preamble.
    var inPanel = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var mine = i >= from && i <= to;
      var t = line.trim();

      if ((i === first || i === end) && mine && FENCE.test(t)) {
        fixed.fences++;
        last = Math.max(0, out.length - 1);
        continue;
      }

      var opens = false; // Does this line open a page, a panel or a beat?
      var cue = '';
      var m = /^(#{1,3})(?:\s+(.*))?$/.exec(t);
      if (m && m[1] === '#') {
        opens = started = true;
        inPanel = false;
      } else if (m && m[1] === '##') {
        if (started) opens = inPanel = true;
      } else if (inPanel) {
        var body = m ? (m[2] || '').trim() : t;
        var plain = mine ? plainCue(body) : body;
        if (plain !== body) {
          line = (m ? '### ' : '') + plain;
          fixed.bold++;
        }
        opens = !!m || isCue(plain);
        if (opens) cue = plain;
      }

      var at = i;
      if (mine && i < to && /^[^:]+:$/.test(cue) && isWords(lines[i + 1])) {
        line = line.trimEnd() + '\t' + lines[i + 1].trim();
        fixed.joined++;
        i++;
      }

      if (opens && (mine || at === to + 1) && out.length && out[out.length - 1].trim() !== '') {
        out.push('');
        fixed.blanks++;
      }
      out.push(line);
      if (mine) last = out.length - 1;
    }

    // A paste that was nothing but its fences still leaves a line to be on.
    if (out.length === 0) out.push('');
    fixed.text = out.join('\n');
    fixed.last = last;
    return fixed;
  }

  /*
   * Converting. A paste never changes what kind of script it lands in: a
   * screenplay pasted into a comic is written out as pages and panels, and a
   * comic pasted into a screenplay as scenes. One scene starts one page and one
   * paragraph is one panel, broken up into pages an artist could draw: six
   * panels a page and four speeches a panel at most, for the writer to move
   * around from there. What the other format has no place for is kept as a
   * [note], and so is a panel's shape, as the shot it stands for.
   */
  var MAX_PANELS = 6;
  var MAX_BALLOONS = 4; // The most ComicRenderer lets by without a warning.
  var SCENE = /^(INT|EXT|EST|INT\.?\/EXT|I\/E)[. ]/i;
  var NUMBER = '(\\d+|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN)';
  var LABELS = new RegExp('^[#*\\s]*(PAGE|PANEL)S?\\s+' + NUMBER + '\\b', 'im');
  var CREDIT_KEY = /^(title|credit|authors?|writers?|artist|series|issue|source|draft date|draft|date|contact|copyright|notes|revision)\s*:/i;

  /** A shooting script numbers its scenes in both margins: "12 INT. HOUSE - DAY 12". */
  function unnumbered(text) {
    return text.replace(/^[ \t]*(\d{1,4}[A-Z]{0,2})\.?[ \t]+((?:INT|EXT|EST|I\/E)[. \/].*)$/gm, function (all, n, slug) {
      slug = slug.trim();
      var end = slug.slice(-n.length - 1);
      return end === ' ' + n ? slug.slice(0, -n.length).trim() : slug;
    });
  }

  /** Whether pasted text, which may be a single scene of it, is a screenplay. */
  function fromPlay(text) {
    if (/^#[ \t]*$|^#\s+(INT|EXT|EST|I\/E)[.\s]/im.test(text) || LABELS.test(text)) return false;
    var scenes = /^[ \t]*(INT|EXT|EST|INT\.?\/EXT|I\/E)[. ]/im.test(text);
    if (!scenes && /^##(\s|$)/m.test(text)) return false;
    var lines = text.split('\n').map(function (l) { return l.trim(); });
    var alone = 0;
    var tagged = 0;
    lines.forEach(function (t, i) {
      if (/^[^:]{1,40}:\s*\S/.test(t) && isCue(t)) tagged++;
      else if (isCharacter(t) && !SCENE.test(t) && !TRANSITION_END.test(t) && !/^[.>!~#=]/.test(t)
        && lines[i + 1] && !isCharacter(lines[i + 1]) && t.length <= 40) alone++;
    });
    return scenes ? alone >= tagged : alone >= 2 && alone > tagged;
  }

  /** Whether pasted text has marks only a comic has. A screenplay's sections use # and ## too. */
  function fromComic(text) {
    if (/^[ \t]*(INT|EXT|EST|INT\.?\/EXT|I\/E)[. ]/im.test(text)) return false;
    if (/^#\s+(INT|EXT|EST|I\/E)[.\s]/im.test(text) || /^###\s+[A-Z][^a-z:\n]*:/m.test(text)) return true;
    // One "THEME: loss" in an outline isn't somebody speaking; a tab after it is.
    var cues = text.split('\n').filter(function (l) { return isCue(l.trim()); });
    var tabbed = cues.filter(function (l) { return /:\t/.test(l); }).length;
    return tabbed > 1 || (/^##(\s|$)/m.test(text)
      && (tabbed === 1 || cues.length > 1 || /^#[ \t]*$/m.test(text) || LABELS.test(text)));
  }

  // Words on the screen and named sounds, which a comic letters on a panel.
  var SCREEN = /^(?:SFX|SUPER|SUPERIMPOSE|SUPERTITLE|CHYRON|CAPTION|SUBTITLE):\s*(\S.*)$/;

  /** A comic's [note]. A colon after capitals would make it somebody speaking. */
  function comicNote(t) {
    t = t.replace(/^\[+|\]+$/g, '').replace(/\s*:$/, '').trim();
    return '[' + (isCue('[' + t) ? t.replace(/\s*:/, ' -') : t) + ']';
  }

  /** A screenplay's speech as beats. A break in it, like (beat), is a second balloon. */
  function toBeats(cue, said) {
    var m = /^(.*?)((?:\s*\([^)]*\))*)\s*\^?$/.exec(cue.replace(/^@/, '').replace(/\*+|^_|_$/g, ''));
    var name = m[1].trim();
    var voice = false;
    var marks = [];
    (m[2].match(/\([^)]*\)/g) || []).forEach(function (e) {
      e = e.slice(1, -1).trim().toUpperCase();
      if (/^CONT(['\u2019]?D|INUED|INUING)?\.?$/.test(e)) return;
      if (/^(V\.?\s?O\.?|VOICE ?OVER)$/.test(e)) voice = true;
      else marks.push(/^(O\.?\s?[SC]\.?|OFF[ -]?(SCREEN|CAMERA)?)$/.test(e) ? 'OFF' : e);
    });
    if (voice) marks = marks.filter(function (e) { return e !== 'OFF'; });
    var parts = [{ how: [], text: [] }];
    said.forEach(function (l) {
      var part = parts[parts.length - 1];
      if (!isParen(l)) { part.text.push(l.replace(/^~\s*/, '')); return; }
      if (part.text.length) parts.push(part = { how: [], text: [] });
      l = l.slice(1, -1).trim();
      if (!/^(a |another )?(beat|pause)\.?$|^then$/i.test(l)) part.how.push(l);
    });
    var out = [];
    parts.forEach(function (part, i) {
      // Someone who only does something, "(yells)", still has a line of their own.
      var line = part.text.length > 0 || parts.length === 1;
      if (!line && !part.how.length) return;
      var how = part.how;
      var tag = voice ? 'CAPTION (' + [name].concat(marks).join(', ') + ')' : '';
      if (!voice) {
        var all = marks.concat(i > 0 ? ['LINKED'] : []);
        var full = all.concat(how.map(function (h) { return h.toUpperCase(); }));
        tag = name + (full.length ? ' (' + full.join(', ') + ')' : '');
        if (line && tag.length <= 40 && !/[:()]/.test(how.join(''))) how = [];
        else tag = name + (all.length ? ' (' + all.join(', ') + ')' : '');
      }
      if (line) out.push(((isCue(tag + ':') ? '' : '### ') + tag + ':\t' + part.text.join(' ')).trim());
      how.forEach(function (h) { out.push(comicNote(h)); });
    });
    return out;
  }

  /**
   * A screenplay as a comic. `at` says what the text goes into: `top` when it
   * starts the script, `page` and `panel` when it lands under one.
   */
  function toComic(text, at) {
    at = at || { top: true };
    var page = !!at.page;
    var panel = !!at.panel;
    var out = [];
    var shape = '';  // What a shot note says of the next panel.
    var asked = [];  // Those notes, kept as they are if no panel follows.
    var tier = { no: 0, left: 0 };
    var early = []; // Words on the screen before anything is: the next panel's.
    var held = []; // Notes from between two scenes, which go under the next heading.
    text = text.replace(/\/\*([\s\S]*?)\*\//g, '[[$1]]').replace(/\[\[([\s\S]*?)\]\]/g, function (m, t) {
      t = t.replace(/\s+/g, ' ').trim();
      return t ? '[[' + t + ']]' : '';
    });
    var lines = text.split('\n').map(function (l) { return l.trim(); });
    var filled = lines.filter(Boolean);
    if (filled.length > 2 && filled.length === lines.length) lines = restoreBreaks(lines);

    function open(needsPanel) {
      if (!page) { out.push('#'); page = true; }
      out = out.concat(held);
      held = [];
      if (needsPanel && !panel) { out.push('##'); panel = true; }
    }
    function describe(t) {
      if (tier.left > 0) { shape = 'TIER ' + tier.no + '. ' + shape; tier.left--; }
      // A spread takes two pages, which the page's own line has to say.
      if (/SPLASH SPREAD/.test(shape) && /^#(\s|$)/.test(out[out.length - 1])) out[out.length - 1] += ' [SPREAD]';
      out.push('## ' + shape + t);
      shape = '';
      asked = [];
      panel = true;
      out = out.concat(early);
      early = [];
    }
    // At the end of a scene. A shot note no panel took is only a note.
    function close() {
      settle();
      if (page) out = out.concat(asked); else held = held.concat(asked);
      asked = [];
      shape = '';
      tier.left = 0;
    }
    function settle() {
      if (!early.length) return;
      open(true);
      out = out.concat(early);
      early = [];
    }
    function note(t, next) {
      var said = t.replace(/^\[+|\]+$/g, '').trim();
      if (said === GUESSED) return;
      var foot = /^Footnote:\s*(.+)$/.exec(said);
      if (foot && panel) { out.push('FOOTNOTE:\t' + foot[1]); return; }
      var shot = /^Shot: (.+)$/.exec(said);
      var cuts = shot && /^quick cuts, (\d+) shots$/.exec(shot[1]);
      if (cuts) { tier.no++; tier.left = +cuts[1]; asked.push(comicNote(t)); return; }
      var shapes = shot ? shot[1].split('; ').map(function (w) { return shapeOf(w); }) : [];
      if (shapes.length && shapes.every(Boolean)) { shape += shapes.join('. ') + '. '; asked.push(comicNote(t)); return; }
      if (next || !page) held.push(comicNote(t));
      else out.push(comicNote(t));
    }

    var i = 0;
    while (i < lines.length && lines[i] === '') i++;
    if (at.top && CREDIT_KEY.test(lines[i] || '')) {
      var keys = [];
      for (; i < lines.length && lines[i] !== ''; i++) {
        if (/^[A-Za-z][A-Za-z0-9 ]*:/.test(lines[i])) keys.push([lines[i].replace(/^authors:/i, 'Author:')]);
        else keys[keys.length - 1].push(lines[i]);
      }
      // A comic's title page gives each key one line.
      out.push(keys.map(function (k) {
        var first = /:$/.test(k[0]) && k.length > 1 ? k.shift() + ' ' : '';
        var said = first + k.join(/^title:/i.test(first || k[0]) ? ' ' : ', ');
        for (var n = 0; n < 2; n++) said = said.replace(/(\*{1,3}|_)(\S(?:.*?\S)?)\1/g, '$2');
        return said;
      }).join('\n'));
    }

    var fresh = true; // At the start of a block, where a cue can be.
    for (; i < lines.length; i++) {
      var t = lines[i];
      if (t === '') { fresh = true; continue; }
      var next = lines[i + 1] || '';
      var m;
      if (/^={3,}$/.test(t)) { fresh = true; continue; }
      if ((m = /^#{1,6}\s*(.*)$/.exec(t)) || (m = /^=\s*(.*)$/.exec(t))) {
        if (m[1]) note(m[1], true);
      } else if (/^\.[^.]/.test(t) || (fresh && SCENE.test(t))) {
        close();
        out.push('# ' + t.replace(/^\.\s*/, '').replace(/\s*#[^#\s][^#]*#$/, ''));
        out = out.concat(held);
        held = [];
        page = true;
        panel = false;
        tier = { no: 0, left: 0 };
        fresh = true;
        continue;
      } else if ((m = /^>\s*(.*?)\s*<$/.exec(t))) {
        open();
        describe(m[1]);
      } else if (/^>/.test(t) || (fresh && !next && isUpper(t) && TRANSITION_END.test(t)) || /^FADE IN[.:]?$/.test(t)) {
        note(t.replace(/^>\s*/, ''));
      } else if (/^\[\[[^\]]*\]\]$/.test(t)) {
        note(t);
      } else if (fresh && next && isCharacter(t) && !/^[!~]/.test(t)) {
        var said = [];
        while (i + 1 < lines.length && lines[i + 1] !== '') said.push(lines[++i]);
        settle();
        open(true);
        out.push(toBeats(t, said));
      } else if ((m = SCREEN.exec(t))) {
        m = [(/^SFX/.test(t) ? 'SFX' : 'CAPTION') + ':\t' + m[1]];
        while (lines[i + 1] && !SCREEN.test(lines[i + 1]) && !/^[.>#=]|^\[\[/.test(lines[i + 1])) m[0] += ' ' + lines[++i];
        if (panel) out.push(m); else early.push(m);
      } else {
        var para = [t.replace(/^[!~]\s*/, '')];
        while (lines[i + 1] && !/^[.>#=]|^\[\[/.test(lines[i + 1])) para.push(lines[++i].replace(/^[!~]\s*/, ''));
        open();
        // Bold at the head of a panel is read as its label.
        describe(para.join(' ').replace(/^(\*{2,3})(.+?)\1/, '$2'));
      }
      fresh = false;
    }
    close();
    if (held.length && !page) out.push('#');
    return paged(roomy(out.concat(held)), at).join('\n\n');
  }

  /** How many go in each of the fewest groups that hold them, as even as can be. */
  function shares(count, most) {
    var groups = Math.ceil(count / most);
    var out = [];
    for (var g = 0; g < groups; g++) out.push(Math.floor(count / groups) + (g < count % groups ? 1 : 0));
    return out;
  }

  /**
   * A panel with more talk than it can hold, continued in blank panels for the
   * writer to describe. Each speech is still a list of its beats here, and is
   * never cut in two: its linked balloons have to share a panel.
   */
  function roomy(items) {
    function balloons(speech) {
      return speech.filter(function (b) { return !/^\[|^SFX\b/.test(b); }).length;
    }
    var out = [];
    for (var i = 0; i < items.length; i++) {
      if (!Array.isArray(items[i])) { out.push(items[i]); continue; }
      var end = i;
      while (end < items.length && (Array.isArray(items[end]) || !/^#/.test(items[end]))) end++;
      var talk = items.slice(i, end);
      var total = talk.reduce(function (n, t) { return n + (Array.isArray(t) ? balloons(t) : 0); }, 0);
      var even = shares(total, MAX_BALLOONS)[0];
      var here = 0;
      talk.forEach(function (t) {
        if (!Array.isArray(t)) { out.push(t); return; }
        var n = balloons(t);
        if (here > 0 && n > 0 && here + n > even) { out.push('##'); here = 0; }
        here += n;
        out = out.concat(t);
      });
      i = end - 1;
    }
    return out;
  }

  /** The line of a page that carries on from the one headed `line`. */
  function continued(line) {
    var place = line.replace(/^#\s*/, '').replace(/\s*\[SPREAD\]$/i, '');
    if (place === '' || LABELS.test('# ' + place)) return '#';
    return '# ' + place.replace(TIME, '') + ' - CONTINUOUS';
  }

  /** Pages of six panels at most. `at.panels` are on the page the paste lands on already. */
  function paged(items, at) {
    var out = [];
    var line = at.slug || '#';
    var have = at.panels || 0;
    // A blank panel the paste is about to fill is not one more.
    if (at.blank && /^##/.test(items[0])) have--;
    var i = 0;
    while (i < items.length) {
      if (/^#(\s|$)/.test(items[i])) { line = items[i]; have = 0; out.push(items[i++]); }
      var end = i;
      while (end < items.length && !/^#(\s|$)/.test(items[end])) end++;
      var count = items.slice(i, end).filter(function (t) { return /^##(\s|$)/.test(t); }).length;
      var room = Math.max(0, MAX_PANELS - have);
      var turns = count <= room ? [count]
        : have > 0 ? [room].concat(shares(count - room, MAX_PANELS)) : shares(count, MAX_PANELS);
      var left = turns.shift();
      for (; i < end; i++) {
        if (/^##(\s|$)/.test(items[i])) {
          if (left === 0) { out.push(continued(line)); left = turns.shift(); }
          left--;
        }
        out.push(items[i]);
      }
    }
    return out;
  }

  // What a panel's first words say about its shape on the page, and the shot
  // that does the same work on a screen. The first of two shapes with the same
  // shot is the one it turns back into. FLASHBACK and MONTAGE are part of the
  // story, and WIDE is a shot already, so they stay in the action.
  var SHOTS = [
    ['SPLASH SPREAD', 'very wide, the biggest moment'],
    ['SPLASH', 'full frame, a big moment'],
    ['BIG PANEL', 'hold on this'], ['LARGE PANEL', 'hold on this'],
    ['TALL PANEL', 'tall, tilt up or down'],
    ['WIDE PANEL', 'wide'],
    ['LETTERBOX', 'very wide'], ['WIDESCREEN', 'very wide'],
    ['ACROSS', 'wide, pan across'],
    ['THIN PANEL', 'a quick glimpse'], ['SLIVER', 'a quick glimpse'],
    ['INSET', 'insert'],
    ['REPEAT PANEL', 'same shot again'], ['REPEAT', 'same shot again'], ['STAT', 'same shot again'],
    ['9-PANEL GRID', 'fast, even cuts'],
    ['BLEED', 'fills the frame'], ['FULL BLEED', 'fills the frame'],
    ['BORDERLESS', 'open, no hard edges'],
    ['BROKEN BORDER', 'breaks out of the frame']
  ];

  function shotOf(shape) {
    return SHOTS.filter(function (s) { return s[0] === shape; })[0][1];
  }

  function shapeOf(shot) {
    return (SHOTS.filter(function (s) { return s[1] === shot; })[0] || [''])[0];
  }

  var SHAPE = /^(SPLASH SPREAD|BROKEN BORDER|REPEAT PANEL|9-PANEL GRID|(LARGE|BIG|TALL|THIN|WIDE) PANEL|FULL BLEED|BORDERLESS|LETTERBOX|WIDESCREEN|SLIVER|SPLASH|ACROSS|TIER( \d+)?|REPEAT|INSET|BLEED|STAT)\s*(\([^)]*\))?\s*[.,:;]\s*/;
  var TIME = /\s+[-\u2013\u2014]\s+(DAY|NIGHT|DAWN|DUSK|MORNING|EVENING|AFTERNOON|LATER|MOMENTS LATER|SAME|CONTINUOUS)$/i;

  /*
   * Guessing where a page happens, when its own line doesn't say. The words
   * below are places a scene is set in, not things that are merely in one. A
   * place counts when the action puts somebody there ("into the kitchen") or
   * opens on it ("The village."), and not when they only look at it.
   */
  var INDOORS = words('apartment attic bakery bar barn basement bathroom bedroom cabin cafe car castle cathedral cave cell cellar chapel church classroom closet corridor diner dungeon elevator factory garage gym hallway hospital hotel house hut kitchen lab laboratory library lobby mall motel museum office palace pub restaurant room saloon school shed shop spaceship stairwell store studio subway temple tent theater theatre tomb train tunnel van warehouse');
  var OUTDOORS = words('alley balcony bay beach bridge camp campsite canal cemetery city cliff clearing coast courtyard desert dock docks driveway farm field forest garden graveyard harbor harbour highway hill hillside hilltop island jungle lake market marketplace meadow mountain mountains ocean orchard park path pier playground plaza pond porch ridge river riverbank riverside road rooftop ruins sea shore sidewalk square street streets summit swamp town trail valley village waterfall woods yard');
  var BEFORE = words('a an the his her their its our my your this that some');
  var PUTS = words('in inside into at on onto through down up along outside across near by around enter enters entering reach reaches reaching');
  var LOOKS = words('look looks looking stare stares staring gaze gazes gazing glance glances glancing point points pointing peer peers map photo picture painting drawing');
  var PLAIN = words('big small old new dark dim bright empty crowded busy quiet silent noisy cold warm hot long narrow wide huge tiny little same whole entire far near other next first last ruined abandoned deserted dusty messy cluttered lonely peaceful beautiful open');
  var TIMES = [
    ['NIGHT', /\b(night|nighttime|midnight|moon|moonlight|moonlit|starry|starlight)\b/i],
    ['DAWN', /\b(dawn|daybreak|sunrise)\b/i],
    ['DUSK', /\b(dusk|sunset|twilight)\b/i],
    ['MORNING', /\bmorning\b/i], ['AFTERNOON', /\bafternoon\b/i], ['EVENING', /\bevening\b/i],
    ['DAY', /\b(daytime|daylight|sunlight|sunlit|sunny|midday|noon)\b/i]
  ];
  var GUESSED = 'Scene guessed from the action';

  function words(list) {
    var out = Object.create(null);
    list.split(' ').forEach(function (w) { out[w] = true; });
    return out;
  }

  /** The place a description is set in: { place, indoors, sure }, or null. */
  function placeIn(text) {
    var w = text.match(/[A-Za-z0-9\u00c0-\u024f'\u2019-]+|[.,;:!?\u2014]/g) || [];
    var low = w.map(function (x) { return x.toLowerCase(); });
    var stop = function (i) { return i < 0 || /^[.,;:!?\u2014]$/.test(w[i]); };
    var unsure = null;
    for (var i = 0; i < w.length; i++) {
      var kind = low[i];
      if (!INDOORS[kind] && !OUTDOORS[kind]) continue;
      // "The forest path" is a path, and a car door is not a car.
      if (INDOORS[low[i + 1]] || OUTDOORS[low[i + 1]]) continue;
      if (/^(doors?|windows?|roof|gate|keys?|sign|lamp|light|lights|wall|floor|seat|fight|vendor|owner|elder|elders)$/.test(low[i + 1] || '')) continue;
      var at = i - 1;
      while (i - at < 4 && !stop(at) && !BEFORE[low[at]] && !PUTS[low[at]] && low[at] !== 'of') at--;
      var led = stop(at) || BEFORE[low[at]] || PUTS[low[at]] || low[at] === 'of';
      var own = led ? w.slice(at + 1, i).filter(function (x) {
        return !PLAIN[x.toLowerCase()] && !/(ing|ed|ly)$/.test(x);
      }) : [];
      if (BEFORE[low[at]]) at--;
      if (kind === 'room' && !own.length) continue;
      var opens = led && stop(at) && (at < 0 || w[at] === '.') && (stop(i + 1) || PUTS[low[i + 1]] || low[i + 1] === 'of' || BEFORE[low[i - 1]] || own.length > 0 || at === -1);
      var looked = low.slice(Math.max(0, at - 3), Math.max(0, at + 1)).some(function (x) { return LOOKS[x]; });
      var found = {
        place: own.concat(w[i]).join(' ').toUpperCase(),
        indoors: /^outside$/.test(low[at] || '') ? false : /^inside$/.test(low[at] || '') ? true : !!INDOORS[kind],
        sure: !looked && !!(opens || PUTS[low[at]])
      };
      if (found.sure) return found;
      if (!looked) unsure = unsure || found;
    }
    return unsure;
  }

  /**
   * A scene heading for a page that has none, or ''. The first scene of a
   * script takes any place its panels name. After that a page is taken to
   * carry on where the last one was, unless its name or its first panel is
   * plainly somewhere else.
   */
  function guessScene(title, told, was) {
    var found = null;
    if (was) told = told.slice(0, 1);
    if (title) told = [title].concat(told);
    for (var i = 0; i < told.length && !(found && found.sure); i++) {
      var here = placeIn(told[i]);
      if (here && (here.sure || !found)) found = here;
    }
    if (!found || (was && !found.sure)) return '';
    var last = found.place.split(' ').pop();
    if (was && was.toUpperCase().split(/[^A-Z0-9'\u2019\u00c0-\u024f]+/).indexOf(last) > -1) return '';
    // "A night market" is a kind of market, not a time of day.
    var rest = told.join(' ').toUpperCase().split(found.place).join(' ');
    var time = TIMES.filter(function (t) { return t[1].test(rest); })[0];
    return (found.indoors ? 'INT. ' : 'EXT. ') + found.place + (time ? ' - ' + time[0] : '');
  }

  /** A panel line's words, and the shapes that stood in front of them. */
  function panelOf(body) {
    var shapes = [];
    body = body.replace(/^\*\*([^*]+)\*\*:?\s*/, function (all, l) { return LABELS.test(l) ? '' : l + ' '; })
      .replace(new RegExp('^PANELS?\\s+' + NUMBER + '\\s*([:.]\\s*|$)', 'i'), '');
    for (var m; (m = SHAPE.exec(body)); body = body.replace(SHAPE, '')) shapes.push(m[1]);
    return { text: body.trim(), shapes: shapes };
  }

  /** What the panels of one page show, from the line under its own. */
  function toldOn(lines, i) {
    var out = [];
    var into = false; // Straight under a panel's line, where it goes on.
    for (; i < lines.length && !/^\s*#(\s|$)/.test(lines[i]); i++) {
      var t = lines[i].trim();
      var m = /^##(?:\s+(.*))?$/.exec(t);
      if (m) { out.push(panelOf((m[1] || '').trim()).text); into = true; }
      else if (t === '' || /^#|^\[/.test(t) || isCue(t)) into = false;
      else if (into) out[out.length - 1] += ' ' + t;
    }
    return out.filter(Boolean);
  }

  /** Action, forced when its first words would be read as something else. */
  function toAction(t) {
    return SCENE.test(t) || /^[.@~>=#!]/.test(t) || (isUpper(t) && TRANSITION_END.test(t)) ? '!' + t : t;
  }

  /** A comic as a screenplay. `at.top` says it starts the script. */
  function toScreenplay(text, at) {
    var top = !at || at.top;
    var out = [];
    var was = '';     // The last scene heading, which a new page may only repeat.
    var named = '';   // And the last page name that was not one.
    var cuts = null;  // The row of panels being read: { tier, n }.
    // Panels copied without the line of the page they are on are still panels.
    var page = !/^\s*#(\s|$)/m.test(text) && /^\s*##(\s|$)/m.test(text);
    var panel = false;
    var beat = null;  // The speech being read: { name, lines }.
    var gap = false;

    function add(t) { beat = null; out.push(t); }
    function grow(t) {
      if (beat) beat.lines[beat.lines.length - 1] += ' ' + t;
      else if (out[out.length - 1] && !/^\[\[/.test(out[out.length - 1])) out[out.length - 1] += ' ' + t;
      else add(toAction(t));
    }
    function speak(t) {
      var m = /^([^:]*):\s*(.*)$/.exec(t) || ['', '', t];
      var e = /^(.*?)\s*\(([^)]*)\)$/.exec(m[1].trim()) || ['', m[1].trim(), ''];
      var name = e[1];
      var how = e[2];
      var said = m[2].trim();
      if (/^FOOTNOTE$/i.test(name)) { if (said) add('[[Footnote: ' + said + ']]'); return; }
      if (/^SFX$/i.test(name)) { if (said) add('SFX: ' + said); return; }
      if (/^CAP(TION)?S?$/i.test(name)) {
        // One with nobody's name on it is words on the screen.
        if (!how || /^(LINKED|CONT)/i.test(how)) { if (said) add('SUPER: ' + said); return; }
        name = how.split(',')[0].trim();
        how = 'V.O.' + how.slice(how.indexOf(',') < 0 ? how.length : how.indexOf(','));
      }
      var mark = '';
      var lines = [];
      var linked = false;
      how.split(',').forEach(function (h) {
        h = h.trim();
        if (/^LINKED$/i.test(h)) linked = true;
        else if (/^(V\.O\.|THOUGHTS?)$/i.test(h)) mark = ' (V.O.)';
        else if (/^OFF([ -]?(PANEL|SCREEN))?$/i.test(h)) mark = mark || ' (O.S.)';
        else if (h) lines.push('(' + h.toLowerCase() + ')');
      });
      // "(small) Ha." is a parenthetical and the words after it.
      var small = /^(\([^)]*\))\s+(\S.*)$/.exec(said);
      if (small) { lines.push(small[1]); said = small[2]; }
      // A line with no words yet keeps its place.
      lines.push(said || '...');
      // Two balloons in a row from one person are one speech. A panel nobody
      // described comes between them on the page, but not on a screen.
      var last = out.filter(Boolean).pop();
      if (last && last.cue && last.name === name && (linked || last.mark === mark)) {
        last.lines = last.lines.concat(lines);
        beat = last;
        return;
      }
      beat = { name: name, mark: mark, cue: (isCharacter(name) ? '' : '@') + (name || 'UNKNOWN') + mark, lines: lines };
      out.push(beat);
    }

    var lines = text.split('\n');
    var head = [];
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (t === '') { gap = true; continue; }
      var m = /^(#{1,3})(?:\s+(.*))?$/.exec(t);
      var body = m ? (m[2] || '').trim() : t;
      if (m && m[1] === '#') {
        page = true;
        panel = false;
        beat = null;
        cuts = null;
        body = body.replace(/\s*\[SPREAD\]\s*$/i, '').replace(new RegExp('^\\**PAGES?\\s+' + NUMBER + '([-\\u2013]\\w+)?\\b\\**\\s*[-\\u2013\\u2014:.]*\\s*', 'i'), '').replace(/^\(?[\w-]+ PANELS?\)?$/i, '');
        if (SCENE.test(body)) {
          var place = body.replace(TIME, '').toUpperCase();
          var same = place === was.replace(TIME, '').toUpperCase()
            && (/CONTINUOUS$/i.test(body) || body.toUpperCase() === was.toUpperCase());
          if (!same) { add(body); was = body; }
        } else {
          var told = toldOn(lines, i + 1);
          var guess = guessScene(body, told, was);
          if (body && body.replace(TIME, '') !== named) {
            named = body.replace(TIME, '');
            if (guess.indexOf('. ' + named.toUpperCase()) < 0) add('# ' + body);
          }
          if (guess) { add(guess); add('[[' + GUESSED + ']]'); was = guess; }
        }
      } else if (m && m[1] === '##' && page) {
        panel = true;
        beat = null;
        var shown = panelOf(body);
        var row = shown.shapes.filter(function (h) { return /^TIER/.test(h); })[0];
        if (row && cuts && cuts.tier === row) cuts.n++;
        else if (row) out.push(cuts = { tier: row, n: 1 });
        else cuts = null;
        var shots = shown.shapes.filter(function (h) { return !/^TIER/.test(h); }).map(shotOf)
          .filter(function (h, n, all) { return all.indexOf(h) === n; });
        body = shown.text;
        if (body && shots.length) add('[[Shot: ' + shots.join('; ') + ']]');
        // A panel nobody has described yet has nothing to say here.
        if (body) add(toAction(body));
        else out.push('');
      } else if (m && m[1] === '##') {
        if (body) add(toAction(body));
      } else if (m || ((panel || !page) && isCue(t) && (page || !CREDIT_KEY.test(t)))) {
        if (body) speak(body);
      } else if (/^\[.*\]$/.test(t)) {
        add('[[' + t.slice(1, -1).trim() + ']]');
      } else if (!page && top && /^[A-Za-z][A-Za-z ]*:/.test(t) && !out.length) {
        head.push(t.replace(/^writer:/i, 'Author:'));
      } else if (panel && !gap) grow(t);
      else if (beat) beat.lines.push(t);
      else add(toAction(t));
      gap = false;
    }

    // Panels side by side in one row are read fast, one after the other.
    var said = out.map(function (o) {
      return !o.tier ? o : o.n > 1 ? '[[Shot: quick cuts, ' + o.n + ' shots]]' : '';
    }).filter(Boolean).map(function (o) { return o.cue ? o.cue + '\n' + o.lines.join('\n') : o; });
    if (head.length) said.unshift(head.join('\n'));
    return said.join('\n\n');
  }

  /**
   * Convert the pasted lines `from` to `to` of a whole script when they are the
   * other kind of script, or answer null. `before` and `after` count the
   * characters already on the first and last lines, as in tidyComic().
   * `last` and `after` say where the caret goes: the end of what was pasted.
   */
  function convert(text, from, to, before, after, comic) {
    var lines = text.split('\n');
    var own = lines[from].slice(0, before || 0);
    var pasted = lines.slice(from, to + 1);
    var rest = after ? pasted[pasted.length - 1].slice(-after) : '';
    pasted[pasted.length - 1] = pasted[pasted.length - 1].slice(0, pasted[pasted.length - 1].length - rest.length);
    pasted[0] = pasted[0].slice(own.length);
    pasted = pasted.join('\n').replace(/^\s*```[\w-]*\n|\n```\s*$/g, '');
    var above = lines.slice(0, from).concat(own === '' ? [] : [own]);
    var top = above.join('').trim() === '';

    if (comic) {
      pasted = unnumbered(fromPrinted(unnumbered(pasted), top));
      if (!fromPlay(pasted)) return null;
      var pages = above.map(function (l) { return /^\s*#(\s|$)/.test(l); }).lastIndexOf(true);
      var marks = above.map(function (l) { return (/^\s*(#{1,2})(\s|$)/.exec(l) || [])[1]; }).filter(Boolean);
      pasted = toComic(pasted, { top: top, page: marks.indexOf('#') > -1, panel: marks[marks.length - 1] === '##' && marks.indexOf('#') > -1,
        slug: pages < 0 ? '' : above[pages].trim(),
        panels: pages < 0 ? 0 : above.slice(pages).filter(function (l) { return /^\s*##(\s|$)/.test(l); }).length,
        blank: /^##\s*$/.test(own) });
    } else {
      if (!fromComic(pasted)) return null;
      // Tidied first, so a name split from its words is back on their line.
      pasted = toScreenplay(tidyComic(pasted).text, { top: top });
    }

    // An empty page or panel the caret was on is the paste's to fill.
    var mark = (/^(#{1,3})\s*$/.exec(own) || ['', ''])[1];
    if (mark && pasted.indexOf('#') === 0 && /^#+/.exec(pasted)[0].length <= mark.length) above.pop();

    // One blank line either side, however many the paste came with.
    while (above.length && above[above.length - 1].trim() === '') above.pop();
    var below = (rest === '' ? [] : [rest]).concat(lines.slice(to + 1));
    while (below.length && below[0].trim() === '') below.shift();
    var head = above.concat(above.length ? [''] : [], pasted.split('\n'));
    return { text: head.concat(below.length ? [''] : [], below).join('\n'), last: head.length - 1 };
  }

  return {
    isUpper: isUpper,
    isCharacter: isCharacter,
    isCue: isCue,
    isScreenplay: isScreenplay,
    TRANSITION_END: TRANSITION_END,
    fromPrinted: fromPrinted,
    tidyComic: tidyComic,
    toComic: toComic,
    toScreenplay: toScreenplay,
    convert: convert,
    // Exposed for the tests, which pin these separately from the whole run:
    // the guard that decides whether to touch the paste at all, and the two
    // reconstructions that do the guessing.
    looksPrinted: looksPrinted,
    restoreBreaks: restoreBreaks,
    titlePage: titlePage
  };
}());

// Node runs this file for tests/paste.test.js; the browser gets the global.
if (typeof module !== 'undefined' && module.exports) module.exports = Paste;
