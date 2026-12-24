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

  return {
    isUpper: isUpper,
    isCharacter: isCharacter,
    isCue: isCue,
    isScreenplay: isScreenplay,
    TRANSITION_END: TRANSITION_END,
    fromPrinted: fromPrinted,
    tidyComic: tidyComic,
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
