/*
 * Tests for the printed-script paste formatter (public/paste.js).
 *
 * Run by tests/run.php along with everything else, or on its own:
 *
 *     node tests/paste.test.js
 *
 * What is worth pinning here is the guessing. The formatter reconstructs
 * structure that a PDF threw away, and it does that from a handful of
 * thresholds and shapes — the width the dialogue column wraps to, the capitals
 * action opens with, the punctuation a finished line ends on. Those are the
 * parts that drift, and the parts where being wrong quietly damages a script.
 */
'use strict';

var Paste = require('../public/paste.js');

var pass = 0;
var fail = 0;

function check(cond, msg) {
  if (cond) {
    pass++;
  } else {
    fail++;
    process.stderr.write('FAIL: ' + msg + '\n');
  }
}

/** Assert on the whole result, and show both sides when it differs. */
function same(got, want, msg) {
  if (got === want) {
    pass++;
  } else {
    fail++;
    process.stderr.write('FAIL: ' + msg + '\n  want: ' + JSON.stringify(want)
      + '\n  got:  ' + JSON.stringify(got) + '\n');
  }
}

var fromPrinted = Paste.fromPrinted;
var lines = function () {
  return Array.prototype.join.call(arguments, '\n');
};

// --- The guard ---------------------------------------------------------------
// Rejoining lines destroys breaks a writer put in on purpose, so text that was
// written rather than printed has to come back byte for byte. This is the test
// that matters most: everything else being wrong costs a tidy-up, this being
// wrong costs work.

var written = lines(
  'INT. HOUSE - DAY', '',
  'She opens the door.',
  'She closes it again.', '',
  'MARA',
  'One.',
  'Two.'
);
same(fromPrinted(written), written, 'a written script is untouched');

var longWritten = [];
for (var i = 0; i < 12; i++) {
  longWritten.push('INT. ROOM ' + i + ' - DAY', '', 'She waits.', '', 'MARA', 'Line ' + i + '.', '');
}
longWritten = longWritten.join('\n').replace(/\n$/, '');
same(fromPrinted(longWritten), longWritten, 'a long written script is untouched');

check(!Paste.looksPrinted(written.split('\n')), 'written text does not look printed');
check(Paste.looksPrinted(['     A', '     B', '     C'].join('\n').split('\n')),
  'margins look printed');
check(Paste.looksPrinted(['12.', 'Anything'].join('\n').split('\n')),
  'furniture looks printed');
// A script cannot be written without blank lines — they are what makes a cue a
// cue — so a long run without them is a page whose extractor dropped them.
check(Paste.looksPrinted(('A\n'.repeat(9)).split('\n')), 'no blank lines looks printed');
check(!Paste.looksPrinted('A\nB\nC'.split('\n')), 'a short run is not enough');

// --- Furniture ---------------------------------------------------------------

var furnished = lines(
  '                                                     12.',
  '     CONTINUED:', '',
  '     INT. DINER - NIGHT', '',
  '     She waits.'
);
check(!/12\.|CONTINUED/.test(fromPrinted(furnished)), 'page number and CONTINUED dropped');

var forms = ['12.', '12', '(CONTINUED)', 'CONTINUED: (2)', '(MORE)', 'Page 4 of 9',
  '12.  CONTINUED:'];
forms.forEach(function (f) {
  var out = fromPrinted(lines('     ' + f, '', '     INT. ROOM - DAY', '', '     She waits.'));
  check(out.indexOf(f) === -1, 'furniture dropped: ' + f);
});

// A running header carries its number out at the right margin. The number comes
// off rather than the line, so a heading sharing the line keeps its slug.
// (Enough margin here to trip the guard — three indented lines is the floor,
// and below it nothing is reshaped at all, which is the point of the guard.)
same(
  fromPrinted(lines(
    '     INT. ROOM - DAY                                   12.', '',
    '     She waits.', '',
    '     He does not.'
  )),
  lines('INT. ROOM - DAY', '', 'She waits.', '', 'He does not.'),
  'a heading keeps its slug when a page number shared the line'
);

// --- Margins in whatever the extractor encoded them as -----------------------
// A PDF sets its margins with ordinary spaces, non-breaking spaces or tabs
// depending on the producer. All three are the same margin.

var printed = lines(
  '                         MARA',
  '               You said ten. It is nearly',
  '               midnight.', '',
  '     INT. DINER - NIGHT', '',
  '     Rain sheets the window. MARA sits alone in the',
  '     back booth.'
);
var shaped = lines(
  'MARA',
  'You said ten. It is nearly midnight.', '',
  'INT. DINER - NIGHT', '',
  'Rain sheets the window. MARA sits alone in the back booth.'
);
same(fromPrinted(printed), shaped, 'space margins');
same(fromPrinted(printed.replace(/ /g, ' ')), shaped, 'non-breaking space margins');
same(fromPrinted(printed.replace(/ {4}/g, '\t')), shaped, 'tab margins');

// --- Unwrapping --------------------------------------------------------------

check(fromPrinted(lines(
  '     A paragraph the page width broke in three',
  '     places, which has to come back as one',
  '     paragraph.', '',
  '     INT. ROOM - DAY'
)).indexOf('broke in three places, which has to come back as one paragraph.') > -1,
  'a broken action paragraph is rejoined');

same(
  fromPrinted(lines(
    '                         MARA',
    '                    (quietly)',
    '               One line here',
    '               and its wrap.'
  )),
  lines('MARA', '(quietly)', 'One line here and its wrap.'),
  'a parenthetical stands alone inside a speech'
);

// A speech the page break split arrives as two, under a second cue marked
// (CONT'D). It is one speech: the printer divided it, not the writer.
same(
  fromPrinted(lines(
    '                         MARA',
    '               You said ten. It is nearly',
    '                         (MORE)', '',
    '                                                     13.',
    '                         MARA (CONT\'D)',
    '               midnight.'
  )),
  lines('MARA', 'You said ten. It is nearly midnight.'),
  'a speech split by a page break is sewn back into one'
);

// --- Title pages -------------------------------------------------------------

same(
  fromPrinted(lines(
    '', '                    KPOP DEMON HUNTERS', '',
    '                        Written by', '',
    '             Danya Jimenez & Hannah McMechan',
    '                      And Maggie Kang', '',
    '                      First Draft',
    '                  nor@sahtupress.com', '',
    'KPOP DEMON HUNTERS                                    2.', '',
    '     INT. SEOUL ARENA - NIGHT', '',
    '     Lights sweep the crowd.'
  )),
  lines(
    'Title: KPOP DEMON HUNTERS',
    'Credit: Written by',
    'Author: Danya Jimenez & Hannah McMechan',
    '   And Maggie Kang',
    'Draft date: First Draft',
    'Contact: nor@sahtupress.com', '',
    'INT. SEOUL ARENA - NIGHT', '',
    'Lights sweep the crowd.'
  ),
  'a printed title page becomes the Fountain keys that produce one'
);

['Written by', 'Screenplay by', 'Story by', 'by'].forEach(function (c) {
  var page = Paste.titlePage(['THE THING', c, 'Nor Sanavongsay']);
  check(page !== null && page.lines[1] === 'Credit: ' + c, 'credit line read: ' + c);
});

// Without a credit line there is nothing to read a title page by, so nothing is
// claimed — and, more importantly, none of it becomes a speech.
check(Paste.titlePage(['SOME UNTITLED THING', 'A Sahtu Press Film']) === null,
  'no credit line means no title page');
var noCredit = fromPrinted(lines(
  '                    SOME UNTITLED THING', '',
  '                    A Sahtu Press Film', '',
  '     INT. ROOM - DAY', '',
  '     A door.'
));
check(noCredit.indexOf('SOME UNTITLED THING\nA Sahtu Press Film') === -1,
  'a credit-less title page never collapses into a cue and a speech');

// At the very top of a script a lone title is still a title.
var scenes = lines('INT. ROOM - DAY', '', 'A door.', '', 'MARA', 'Hello.');
same(fromPrinted(lines('NIGHT RAIN', '', scenes), true), lines('Title: NIGHT RAIN', '', scenes), 'a lone title becomes one');
same(fromPrinted(lines('NIGHT RAIN', '', scenes)), lines('NIGHT RAIN', '', scenes), 'but only at the top of a script');
same(fromPrinted(lines('Night Rain', '', 'by A. N. Author', '', '', scenes), true),
  lines('Title: Night Rain', 'Credit: by', 'Author: A. N. Author', '', scenes), 'a credit sharing its line with the writer');
same(fromPrinted(lines('NIGHT RAIN', '', 'Written by:', 'A. N. Author', '', scenes), true),
  lines('Title: NIGHT RAIN', 'Credit: Written by:', 'Author: A. N. Author', '', scenes), 'a title page out of a word processor');
[lines('MARA', 'Hello.', '', scenes), lines('OVER BLACK.', '', scenes), lines('CUT TO:', '', scenes), scenes, 'NIGHT RAIN',
  lines('Title: Rain', '', scenes), lines('Rain falls by Mara.', '', scenes), lines('A long walk home.', '', 'by the river he waits.', '', 'MARA', 'Hello.'),
  lines('# INT. A - DAY', '', '## x', '', 'MARA:\tHi.')].forEach(function (t) {
  same(fromPrinted(t, true), t, 'no title is made up for ' + JSON.stringify(t.slice(0, 30)));
});

// A scene pasted from the middle of a script also sits above the next heading.
// The credit line is what tells it from a title page, so this must still shape.
check(fromPrinted(printed).indexOf('You said ten. It is nearly midnight.') > -1,
  'a mid-scene excerpt above the first heading is still reshaped');

// --- Structure rebuilt from nothing ------------------------------------------
// Some extractors keep the line breaks and drop every blank line. What is left
// has no blocks at all, and Fountain cannot read a cue without a blank above it.

var flat = lines(
  'OVER SONY LOGO:',
  'NY1 REPORTER (V.O.)',
  'We come to you now with revelations',
  'about last week\'s attack in London.',
  'SPIDER-MAN (V.O.)',
  'Do it! Execute them all!',
  'EXPLOSIONS from the Tower Bridge.',
  'DRONES FIRE! OVER MARVEL LOGO:',
  '2.',
  'QUENTIN BECK (V.O.)',
  'Spider-Man\'s real... Spider-Man\'s',
  'real name is...',
  'A DISTORTED SOUND VORTEX, then--',
  'EXT. MADISON SQUARE GARDEN - DAY',
  'The last moments of Quentin Beck\'s broadcast from the end of',
  'FAR FROM HOME.',
  'J. JONAH JAMESON (ON SCREEN)',
  'That\'s right, folks. Peter Parker.',
  'A 17-year-old high school',
  'delinquent harboring a homicidal',
  'hunger is in fact the vile',
  'vigilante villain Spider-Man.',
  'BYSTANDER #1 (O.S.)',
  '(re: MJ)',
  'She knows him.'
);

same(
  fromPrinted(flat),
  lines(
    'OVER SONY LOGO:', '',
    'NY1 REPORTER (V.O.)',
    'We come to you now with revelations about last week\'s attack in London.', '',
    'SPIDER-MAN (V.O.)',
    'Do it! Execute them all!', '',
    'EXPLOSIONS from the Tower Bridge.', '',
    'DRONES FIRE! OVER MARVEL LOGO:', '',
    'QUENTIN BECK (V.O.)',
    'Spider-Man\'s real... Spider-Man\'s real name is...', '',
    'A DISTORTED SOUND VORTEX, then--', '',
    'EXT. MADISON SQUARE GARDEN - DAY',
    'The last moments of Quentin Beck\'s broadcast from the end of FAR FROM HOME.', '',
    'J. JONAH JAMESON (ON SCREEN)',
    'That\'s right, folks. Peter Parker. A 17-year-old high school delinquent '
      + 'harboring a homicidal hunger is in fact the vile vigilante villain Spider-Man.', '',
    'BYSTANDER #1 (O.S.)',
    '(re: MJ)',
    'She knows him.'
  ),
  'an extractor dump with no blank lines is given its blocks back'
);

// The three judgements that whole run rests on, pinned one at a time.

// A cue announces itself by being uppercase, extension and all.
['NY1 REPORTER (V.O.)', 'E.D.I.T.H. (V.O.)', 'BYSTANDER #1 (O.S.)',
  'J. JONAH JAMESON (ON SCREEN)', 'QUENTIN BECK (CONT\'D)'].forEach(function (c) {
  check(Paste.isCharacter(c), 'reads as a cue: ' + c);
});
['Do it! Execute them all!', 'She knows him.', 'A 17-year-old high school'].forEach(function (d) {
  check(!Paste.isCharacter(d), 'does not read as a cue: ' + d);
});

// A speech ends at a line too wide for the dialogue column...
check(Paste.restoreBreaks(['MARA', 'Short line.',
  'This line is far too wide to have been set in a dialogue column.'])
  .join('\n').indexOf('Short line.\n\nThis line is far') > -1,
  'a line too wide for the column ends the speech');

// ...or at one that opens in capitals the way action does, which is what
// separates "EXPLOSIONS from the Tower Bridge." from the speech above it.
check(Paste.restoreBreaks(['MARA', 'Do it!', 'EXPLOSIONS from the bridge.'])
  .join('\n').indexOf('Do it!\n\nEXPLOSIONS') > -1,
  'capitals opening a line end the speech');
check(Paste.restoreBreaks(['MARA', 'Do it!', 'A DISTORTED SOUND VORTEX, then--'])
  .join('\n').indexOf('Do it!\n\nA DISTORTED') > -1,
  'a capitals run after a short word still ends the speech');
check(Paste.restoreBreaks(['MARA', 'I told you.', 'I said NO.'])
  .join('\n').indexOf('I told you.\n\nI said NO.') === -1,
  'capitals inside a line do not end the speech');

// A line stopping mid-sentence is finished by the line under it, whatever case
// that one is in — otherwise a shot ending a paragraph reads as a cue.
check(Paste.restoreBreaks(['Action running on to the end of',
  'FAR FROM HOME.']).join('\n').indexOf('\n\n') === -1,
  'an unfinished line keeps the uppercase line below it');
check(Paste.restoreBreaks(['Action that finished.', 'MARA', 'Hello.'])
  .join('\n').indexOf('finished.\n\nMARA') > -1,
  'a finished line lets the cue below it open a block');

// --- A whole film out of a PDF ------------------------------------------------
// Enough lines for the columns to be measured, with a header on every page.

var film = [];
for (var pg = 1; pg <= 4; pg++) {
  film.push('NIGHT RAIN - SHOOTING DRAFT 4/09/25 ' + pg + '.');
  for (var sp = 0; sp < 5; sp++) {
    film.push('MARA', 'I walked the whole way in the rain', 'and nobody was there.',
      'She takes off her coat and hangs it on the hook by the door.');
  }
}
var shot = fromPrinted(film.concat([
  'MARA', 'You came!', 'She laughs out loud.',
  'TOMAS (CONT\u2019D)', 'AGH! Give me that! WHY ARE YOU', 'LATE?',
  'The rain has soaked through his coat to the floor.',
  'He drips.',
  'A cat walks past them both, and then it walks all the way-',
  'back again.',
  'NIGHT RAIN - SHOOTING DRAFT 4/09/25 MARA', 'Stay.',
  'TOMAS', 'Rain on the river', 'Rain on the road', 'Who will be left at the end of the',
  'day?', 'Only the rain'
]).join('\n'));
var has = function (want, msg) { check(shot.indexOf(want) > -1, msg + ': ' + want); };
check(shot.indexOf('SHOOTING DRAFT') === -1, 'the header goes from every page');
has('I walked the whole way in the rain and nobody was there.\n\nShe takes', 'a speech is rejoined, and ends');
has('You came!\n\nShe laughs out loud.', 'short action does not join the speech above it');
has('(CONT\u2019D)\nAGH! Give me that! WHY ARE YOU LATE?\n\nThe rain', 'a shout stays under its name');
has('floor.\n\nHe drips.', 'paragraphs of action stay apart');
has('all the way-back again.', 'a line broken at a hyphen gains no space');
has('\n\nMARA\nStay.', 'a header run into a name leaves the name');
has('TOMAS\nRain on the river\nRain on the road\nWho will be left at the end of the day?\nOnly the rain', 'a song keeps its lines');

['TEASER', 'COLD OPEN', 'ACT ONE', 'ACT II - THE HOUSE'].forEach(function (t) {
  check(fromPrinted(lines(t, '', scenes), true) === lines(t, '', scenes), 'not a title: ' + t);
});
['by the river he waits.', "by Mara's car, waiting.", 'By Dawn'].forEach(function (t) {
  check(fromPrinted(lines('Night falls.', t, '', scenes), true) === lines('Night falls.', t, '', scenes), 'not a credit: ' + t);
});
var dated = [];
for (var d = 1; d < 4; d++) dated.push('INT. HOUSE - DAY', 'Rain runs down the glass of the only window in the room, and it', 'does not stop.',
  'MARA', 'Meet me there on 12/24/25 at 7.', 'TOMAS (O.S.)', 'I know.', d + '.');
check(fromPrinted(dated.join('\n'), true).split('Meet me there on 12/24/25 at 7.').length === 4, 'a date in a speech is not a header');

check(fromPrinted('FAN 1\nHi.\n\nFAN 2\nHi.\n\nFAN 3\nHi.\n12.').indexOf('FAN 3') > -1, 'names that count up are not headers');
var bare = '# INT. A - DAY\n## Mara.\nMARA:\tHi.\n## Tomas.\nTOMAS:\tHi.\n# INT. B - DAY\n## Mara.\nMARA:\tHi.\n12.';
check(fromPrinted(bare) === bare, 'a comic script is never reshaped as a printed page');

require('./screenplay-examples.json').forEach(function (e) {
  check(Paste.isScreenplay(e.in) === e.screenplay, 'a screenplay or not: ' + e.name);
});

// --- Tidying a comic paste ----------------------------------------------------

// The rules it shares with ComicTidy, held to the same answers.
require('./tidy-examples.json').forEach(function (e) {
  var out = Paste.tidyComic(e.in).text;
  check(out === e.out, 'shared example: ' + e.name);
  check(Paste.tidyComic(out).text === out, 'a second pass changes nothing: ' + e.name);
});

var PANEL = '# A\n\n## x\n\n';
function tidied(text) { return Paste.tidyComic(PANEL + text).text.slice(PANEL.length); }

check(tidied('**NOI:** Sorry!') === 'NOI:\tSorry!', 'a bold cue loses its asterisks');
check(tidied('**NOI**: Sorry!') === 'NOI:\tSorry!', 'with the colon outside them too');
check(tidied('**NOI (OFF):** I **mean** it.') === 'NOI (OFF):\tI **mean** it.', 'bold inside the line stays');
check(tidied('### **NOI:** Sorry!') === '### NOI:\tSorry!', 'the long form of a bold cue');
check(tidied('**NOI:**\n\tSorry!') === 'NOI:\tSorry!', 'a bold cue that is split is joined');
check(tidied('**NOI:**\nSorry!') === 'NOI:\nSorry!', 'its words stay put when they are not indented');
['**Loud** noise.', '**Note:** hold here.', 'She yells **STOP:** twice.', '**PANEL 2:** Mai.']
  .forEach(function (t) { check(tidied(t) === t, 'not a bold cue: ' + t); });
check(Paste.tidyComic('**CONTACT:** noi').text === '**CONTACT:** noi', 'a bold line outside a panel stays');

check(Paste.tidyComic('```markdown\n# A\n\n## x\n```').text === '# A\n\n## x', 'fences around the paste go');
check(Paste.tidyComic('\n```\n# A\n```\n').text === '\n# A\n', 'blank lines around a fence stay');
check(tidied('one\n```\ntwo') === 'one\n```\ntwo', 'a fence in the middle stays');
check(Paste.tidyComic('```\n```').text === '', 'nothing but fences leaves an empty line');

// Only the pasted lines change, read in the light of the script around them.
var around = '# A\n## old\nNOI:\n\told split\n**MAI:** new\nKEO:\n\tnew split\n## old two\n**BO:** old\n```';
var part = Paste.tidyComic(around, 4, 6);
check(part.text === '# A\n## old\nNOI:\n\told split\n\nMAI:\tnew\n\nKEO:\tnew split\n\n## old two\n**BO:** old\n```',
  'the lines around the paste are left as they were, bar the seam');
check(part.text.split('\n')[part.last] === 'KEO:\tnew split', 'it says where the last pasted line went');
check(Paste.tidyComic(PANEL + 'one\nNOI:\n\told words', 4, 5).text === PANEL + 'one\n\nNOI:\n\told words',
  'words that were already there are not pulled up');
part = Paste.tidyComic('# A\n\n```\n## x\n```\nold', 2, 4);
check(part.text === '# A\n\n## x\nold' && part.last === 2, 'a closing fence leaves the caret on the line above');

// A paste that lands inside a line: the text already there is not the paste's.
part = Paste.tidyComic('## ```markdown\n# A\n\n## x\n```Title: X', 0, 4, 3, 8);
check(part.text === '## \n\n# A\n\n## x\nTitle: X', 'fences go from a line that has other text');
check(part.fences === 2, 'and both are counted');
part = Paste.tidyComic(PANEL + '**NOI:** Hi\n**MAI:** Yo there', 4, 5, 9, 6);
check(part.text === PANEL + '**NOI:** Hi\n\nMAI:\tYo there', "a first line the writer began is theirs");

// --- Converting a paste of the other kind ------------------------------------

function whole(t, comic) { var m = Paste.convert(t, 0, t.split('\n').length - 1, 0, 0, comic); return m && m.text; }
var ONE = 'INT. HOUSE - DAY #4#\n\nRain falls.\nIt does not stop.\n\n';
var TWO = 'MARA\nHello.\n\nTOMAS\nHi.\n';

same(whole('Title:\n    _**Rain**_\n    Part One\nAuthors: A\nCredit: by\n\nFADE IN:\n\n' + ONE + TWO + '\nCUT TO:\n\nEXT. FIELD - DAY\n\nWind.\n', true),
  'Title: Rain Part One\nAuthor: A\nCredit: by\n\n# INT. HOUSE - DAY\n\n[FADE IN]\n\n## Rain falls. It does not stop.\n\nMARA:\tHello.\n\nTOMAS:\tHi.\n\n[CUT TO]\n\n# EXT. FIELD - DAY\n\n## Wind.',
  'a scene is a page and a paragraph is a panel');
function beat(t) { return whole(ONE + t, true).split('\n\n').slice(2).join('\n\n'); }
[['MARA (V.O.) (CONT\u2019D)\nHello.', 'CAPTION (MARA):\tHello.', 'a voice over is a caption'],
  ['MARA (O.S.)\nHello.', 'MARA (OFF):\tHello.', 'off screen is off panel'],
  ['MARA ^\n(quietly)\nHello\nyou.', 'MARA (QUIETLY):\tHello you.', 'a parenthetical goes in the name'],
  ['MARA\nOne.\n(beat)\nTwo.\n(to Mai)\nThree.', 'MARA:\tOne.\n\nMARA (LINKED):\tTwo.\n\nMARA (LINKED, TO MAI):\tThree.', 'a break is a linked balloon'],
  ['MARA\n(looking back at the long road behind them both)\nHi.', 'MARA:\tHi.\n\n[looking back at the long road behind them both]', 'one too long for a name is a note'],
  ['MARA\nHi.\n(yells)', 'MARA:\tHi.\n\n[yells]', 'one with nothing after it is a note'],
  ['MARA\n(yells)', 'MARA (YELLS):', 'a name with nothing said is kept'],
  ['@McCloud\nHi.', '### McCloud:\tHi.', 'a name that is not in capitals'],
  ['# Act two\n\n= They meet.\n\n[[check: this]]\n\n/* cut\n\nthis */', '[check: this]\n\n[cut this]\n\n[Act two]\n\n[They meet.]', 'sections and notes are notes, not pages'],
  ['> NIGHT FALLS <\n\n!TITLE:', '## NIGHT FALLS\n\n## TITLE:', 'centered and forced lines'],
  ['**BANG.** She turns.', '## BANG. She turns.', 'bold does not turn into a panel label']
].forEach(function (c) { same(beat(c[0]), c[1], c[2]); });
same(whole('INT. HOUSE - DAY\nRain falls.\nMARA\nHello.', true), '# INT. HOUSE - DAY\n\n## Rain falls.\n\nMARA:\tHello.', 'no blank lines at all');
same(whole(TWO, true), '#\n\n##\n\nMARA:\tHello.\n\nTOMAS:\tHi.', 'speeches alone get a page and a panel');

// Into the middle of a comic, on the empty panel the writer had just started.
var mid = Paste.convert('# EXT. ROAD - DAY\n\n## Dust.\n\n## ' + TWO + '\n# EXT. HILL - DAY', 4, 9, 3, 0, true);
same(mid.text, '# EXT. ROAD - DAY\n\n## Dust.\n\n## \n\nMARA:\tHello.\n\nTOMAS:\tHi.\n\n# EXT. HILL - DAY', 'into a comic already under way');
same(mid.text.split('\n')[mid.last], 'TOMAS:\tHi.', 'the caret goes to the end of it');

same(whole('Title: Rain\nWriter: A\n\n# PAGE 1: EXT. MARKET - NIGHT [SPREAD]\n\n## **PANEL 1:** SPLASH. INSET (TOP, LEFT). Stalls.\n\nCAPTION (NOI):\tOnce.\n\nCAPTION:\tLater.\n\nSFX:\tKRAK\n\n[a note]\n\n# EXT. MARKET - CONTINUOUS\n\n## She runs.\nFast.\n\nNOI (OFF, WHISPER):\tHey!\n\nNOI (LINKED):\tYou!\n\nNOI (THOUGHT):\t(small) Ha.\n\n#\n\n##\n\n## INT. on the sign.\n\n### Mai:\tYes.\n', false),
  'Title: Rain\nAuthor: A\n\nEXT. MARKET - NIGHT\n\n[[Shot: full frame, a big moment; insert]]\n\nStalls.\n\nNOI (V.O.)\nOnce.\n\nSUPER: Later.\n\nSFX: KRAK\n\n[[a note]]\n\nShe runs. Fast.\n\nNOI (O.S.)\n(whisper)\nHey!\nYou!\n\nNOI (V.O.)\n(small)\nHa.\n\n!INT. on the sign.\n\n@Mai\nYes.',
  'a comic as a screenplay');
same(whole('NOI:\tHi.\n\nMAI:\tYo.', false), 'NOI\nHi.\n\nMAI\nYo.', 'balloons alone');

same(Paste.convert('# EXT. ROAD - DAY\n\n## ' + ONE + TWO, 2, 11, 3, 0, true).text.split('\n\n').slice(0, 3).join('|'), '# EXT. ROAD - DAY|# INT. HOUSE - DAY|## Rain falls. It does not stop.', 'a new scene replaces the empty panel it was pasted on');

same(beat('**MARA** (O.S.)\nHi.'), 'MARA (OFF):\tHi.', 'a bold name loses its asterisks');
same(whole('12 INT. HOUSE - DAY 12\n\nRain.\n\n12A EXT. ROAD 66\n\nDust.\n\n' + TWO, true),
  '# INT. HOUSE - DAY\n\n## Rain.\n\n# EXT. ROAD 66\n\n## Dust.\n\nMARA:\tHello.\n\nTOMAS:\tHi.', 'scene numbers in the margins go, and a number of its own stays');
same(whole('# PAGE ONE (FIVE PANELS)\n\n## PANEL 1\nThe door opens.\n\n## Panel 2: Rain.\n\nNOI:\n\tHi there.\n\n**MAI:** Yo.\n\nARTIST:\tHm.\n\nCAP:\tLater.', false),
  'The door opens.\n\nRain.\n\nNOI\nHi there.\n\nMAI\nYo.\n\nARTIST\nHm.\n\nSUPER: Later.', 'a comic out of a chat window');

[['# Act one\n\n## The house\n\nMara waits.', false], ['# Act one\n\n## The house\n\nTHEME: loss', false], [ONE + TWO, false], ['# INT. A\n\n## x\n\nNOI:\tHi.', true], ['NOI:\tHi.\n\nMAI:\tYo.', true],
  ['One line.\nAnother.', true], ['One line.\nAnother.', false], ['# Act one\n\n' + ONE + TWO, false], ['PAGE ONE\n\nINT. A - DAY\n\nPANEL 1\nx\n\n' + TWO, true]]
  .forEach(function (c) { check(whole(c[0], c[1]) === null, 'left alone: ' + JSON.stringify(c)); });

// --- Pages an artist can draw ------------------------------------------------

function actions(n) { var a = []; for (var i = 1; i <= n; i++) a.push('Thing ' + i + ' happens.'); return a.join('\n\n'); }
function panels(comic) {
  return ('\n' + comic).split(/\n#(?=\s|$)/).slice(1).map(function (p) { return (p.match(/^##(\s|$)/gm) || []).length; }).join(' ');
}
[[6, '6'], [7, '4 3'], [12, '6 6'], [13, '5 4 4']].forEach(function (c) {
  same(panels(whole('INT. HOUSE - DAY\n\n' + actions(c[0]), true)), c[1], c[0] + ' panels, six a page at most');
});
same(whole('INT. HOUSE - DAY\n\n' + actions(7), true).match(/^# .*/gm).join('|'), '# INT. HOUSE - DAY|# INT. HOUSE - CONTINUOUS', 'the next page is the same scene');
same(Paste.convert('# EXT. ROAD - DAY\n\n## a\n\n## b\n\n## c\n\n## d\n\n## ' + actions(4) + '\n\n' + TWO, 10, 22, 3, 0, true).text.match(/^#.*/gm).join('|'),
  '# EXT. ROAD - DAY|## a|## b|## c|## d|## Thing 1 happens.|## Thing 2 happens.|# EXT. ROAD - CONTINUOUS|## Thing 3 happens.|## Thing 4 happens.', 'the panels already on the page count');

function talk(n) { var a = []; for (var i = 0; i < n; i++) a.push((i % 2 ? 'MARA' : 'TOMAS') + '\nLine ' + i + '.'); return a.join('\n\n'); }
function balloons(comic) { return comic.split(/^##(?=\s|$)/m).slice(1).map(function (p) { return (p.match(/:\t/g) || []).length; }).join(' '); }
[[4, '4'], [5, '3 2'], [9, '3 3 3']].forEach(function (c) {
  same(balloons(whole('INT. HOUSE - DAY\n\nRain.\n\n' + talk(c[0]), true)), c[1], c[0] + ' speeches, four a panel at most');
});
same(balloons(whole('INT. HOUSE - DAY\n\nRain.\n\n' + talk(3) + '\n\nMARA\nA.\n(beat)\nB.', true)), '3 2', 'linked balloons share a panel');
same(whole('INT. HOUSE - DAY\n\nSUPER: 1975\n\nRain.\n\nSFX: BOOM\n\n' + TWO, true),
  '# INT. HOUSE - DAY\n\n## Rain.\n\nCAPTION:\t1975\n\nSFX:\tBOOM\n\nMARA:\tHello.\n\nTOMAS:\tHi.', 'words on the screen and sounds go on a panel');

// --- Shots -------------------------------------------------------------------

var SHAPED = '# EXT. MARKET - NIGHT\n\n## SPLASH. Stalls.\n\n## TIER 1. BORDERLESS. Noi runs.\n\n## TIER 1. A guard.\n\nNOI:\tHi.\n\nFOOTNOTE:\t*Hello\n\n# EXT. CANAL - NIGHT [SPREAD]\n\n## SPLASH SPREAD. She leaps.';
var shots = whole(SHAPED, false);
same(shots, 'EXT. MARKET - NIGHT\n\n[[Shot: full frame, a big moment]]\n\nStalls.\n\n[[Shot: quick cuts, 2 shots]]\n\n[[Shot: open, no hard edges]]\n\nNoi runs.\n\nA guard.\n\nNOI\nHi.\n\n[[Footnote: *Hello]]\n\nEXT. CANAL - NIGHT\n\n[[Shot: very wide, the biggest moment]]\n\nShe leaps.', 'a panel shape is a shot note');
same(Paste.toComic(shots), SHAPED, 'and turns back into the shape');
['TALL PANEL', 'BIG PANEL', 'THIN PANEL', 'WIDE PANEL', 'INSET', 'LETTERBOX', 'ACROSS', 'REPEAT PANEL', '9-PANEL GRID', 'BLEED', 'BROKEN BORDER'].forEach(function (k) {
  same(Paste.toComic(Paste.toScreenplay('# INT. A\n\n## ' + k + '. Rain.')), '# INT. A\n\n## ' + k + '. Rain.', k + ' there and back');
});
same(Paste.toComic('INT. A\n\n[[Shot: from the roof]]\n\nRain.'), '# INT. A\n\n[Shot: from the roof]\n\n## Rain.', 'a shot note of the writer\u2019s own stays a note');
same(Paste.toScreenplay('# INT. A\n\n## TIER. Rain.\n\n## Wind.'), 'INT. A\n\nRain.\n\nWind.', 'one panel is not a row');
same(Paste.toScreenplay('# INT. A\n\n## Rain.\n\nNOI:\tHurry!\n\nNOI:\tHurry!\n\n##\n\nNOI:\tNow!'), 'INT. A\n\nRain.\n\nNOI\nHurry!\nHurry!\nNow!', 'one person going on is one speech');

// --- Guessing the scene ------------------------------------------------------

function headings(pages) {
  return Paste.toScreenplay(pages.map(function (p) { return '#\n\n## ' + p; }).join('\n\n')).split('\n\n')
    .filter(function (l) { return /^(INT|EXT)\. /.test(l); }).join(' | ');
}
[[['The sisters run down the forest path at night.'], 'EXT. FOREST PATH - NIGHT', 'a place somebody is in'],
  [['The village. Dark spirits swarm the houses.'], 'EXT. VILLAGE', 'a place the panel opens on'],
  [['A crowded night market under lanterns.'], 'EXT. NIGHT MARKET', 'a night market is not a time'],
  [['Noi waits.\n\n## She sits in a cluttered kitchen. Sunrise.'], 'INT. KITCHEN - DAWN', 'from a later panel'],
  [['Noi waits outside the house.'], 'EXT. HOUSE', 'outside is outside'],
  [['Noi stands in the kitchen.', 'She looks back at the village.', 'Noi grins.'], 'INT. KITCHEN', 'looking at a place is not being there'],
  [['Noi stands in the kitchen.', 'In the kitchen, Mai stirs a pot.', 'Mai steps into the alley.'], 'INT. KITCHEN | EXT. ALLEY', 'only a new place is a new scene'],
  [['Noi opens a car door.', 'Close on her eyes.'], '', 'nothing to go on']
].forEach(function (c) { same(headings(c[0]), c[1], c[2]); });
same(Paste.toScreenplay('#\n\n## Mai is in the garden.'), 'EXT. GARDEN\n\n[[Scene guessed from the action]]\n\nMai is in the garden.', 'a guess says it is one');
same(Paste.toComic('EXT. GARDEN\n\n[[Scene guessed from the action]]\n\nMai is in the garden.'), '# EXT. GARDEN\n\n## Mai is in the garden.', 'and the note goes on the way back');
same(Paste.toScreenplay('# The chase\n\n## Mai runs through the alley.'), '# The chase\n\nEXT. ALLEY\n\n[[Scene guessed from the action]]\n\nMai runs through the alley.', 'a page with a name keeps it');

same(Paste.toComic('INT. A\n\nRain.\n\n[[Shot: insert]]\n\nEXT. B\n\nWind.\n\n[[Shot: wide]]'), '# INT. A\n\n## Rain.\n\n[Shot: insert]\n\n# EXT. B\n\n## Wind.\n\n[Shot: wide]', 'a shot note with no panel after it stays a note');
same(Paste.toComic('INT. A\n\nRain.\n\nSUPER: one\ntwo'), '# INT. A\n\n## Rain.\n\nCAPTION:\tone two', 'a caption keeps its second line');
same(Paste.toScreenplay('# EXT. ROAD\n\n## Mai walks.\n\n# The chase\n\n## Mai runs into the kitchen.\n\n## She looks into the alley.'), 'EXT. ROAD\n\nMai walks.\n\n# The chase\n\nINT. KITCHEN\n\n[[Scene guessed from the action]]\n\nMai runs into the kitchen.\n\nShe looks into the alley.', 'a named page can be somewhere new');

process.stdout.write('\n#counts ' + pass + ' ' + fail + '\n');
process.exit(fail === 0 ? 0 : 1);
