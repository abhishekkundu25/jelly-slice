# The rules

What makes one want one more go, why it is built so, and what players made of code say about it. All numbers are in [`src/game/tuning.ts`](../src/game/tuning.ts).

## The loops

**Ten seconds.** A wave comes up in a shape. You see the shape, find the stroke that goes through it, and cut. The halves hang for a moment and can be cut again. Then the next shape comes. Every pattern has a moment in which one stroke, straight or bent, goes through all of it, and to know that moment is what you learn.

**Half a minute.** Liquid fills the meter, and lines do too. When it is full, a star comes up first and the other jellies follow one by one. Now you choose. If you cut the star at once, weightless is short. If you let the sky fill up first, it lasts nearly twice as long and pays for every jelly caught. If you wait too long, the star is gone and comes again two waves later.

**A round.** One to four minutes. Waves come in sets of six that swell and ebb, with a pause after each. It ends with the third heart. The next jelly can be cut about one second after a new round starts.

**A week.** First you see that animals have habits, then you know the moment of each pattern, then you hold the star, then you leave weightless with an empty sky every time. There are four records: score, longest line, most cuts in one weightless, and clean cuts in a row. There is always one next small feat. The round of the day has the same waves for everybody, and the first go counts. Nothing is locked, nothing runs out, and nothing is lost by staying away.

## The first 15 seconds

A new player gets the mode `first`. It has no text and tosses things in an order in which they explain themselves:

1. One giant, slow, in the middle. It comes again until somebody cuts it. Falling costs nothing here.
2. An ordinary one, a little higher.
3. Two side by side at the same height. One stroke through both is the obvious thing to try, and it pays more.
4. Two with liquid in them. The meter rises.
5. A burr, alone and slow. One looks at it before one can touch it by mistake.
6. A burr on one side and a jelly on the other.
7. Two bears full of honey. For most players the meter is full now or soon after, and the star comes.

A beginner made of code is weightless after about 19 seconds. Then the round goes on as any other. In the lessons a burr takes a heart, but never the last one.

## The start knows who plays

`records.usual` is what somebody makes now: the middle one of the last three ordinary rounds. The best round does not count for this, because one lucky round would then end the help for ever. It never matters in the round of the day.

- **Below 1000 points** falling costs nothing before three jellies were cut, and the meter starts at 85% instead of 30%. Without that the second round is a wall: a child made of code lost its hearts in 19 seconds and never saw weightless again, also after a single good round. Now it plays about 33 seconds, and two rounds in three have weightless in them.
- **From 2000 points on** the round starts as if some waves had gone by, one for each 1000 points and 14 at most, which is a quarter of the way to full heat. Who has earned it need not wait a minute for the first danger.

## What flies

A mould of its own means a behaviour of its own, so that one can read a wave from its silhouettes.

| | What it does |
|---|---|
| Pudding, cube, ring, dome, wheel, wedge | Ordinary. May hold cherry syrup, which one sees |
| Small ones | Come as a rain, 15 points instead of 10 |
| Giant pudding | Stays long and takes many cuts. Its pieces pay double, five cuts are "Carved" |
| Bear | Slow and heavy, always full of honey, which fills the meter 1.7 times as much |
| Bunny | Low, quick hops in a row |
| Duck | Crosses from one side to the other |
| Octopus | Whirls, and its pieces pay double |
| Two hearts | Rare. Both in one stroke give a heart back, or 100 points if none is missing |
| Golden duck (`sunset`) | Rare and fast, 100 points |
| Star (`rainbow`) | Starts weightless. It hangs in the upper middle, not behind the meter. Nothing else is a star or has all the colours |
| Burr | Must not be cut |

**Others come later** (`GUESTS` in `cast.ts`), so that one still meets somebody new in the tenth round and in the thirtieth. Nothing is locked, nothing tells of it, and nothing has to be done for it. A set of waves may bring one mould and one colour among the old ones. In the round in which somebody can come for the first time, the first set that has a face brings them. The round of the day may bring anybody, and the same to everybody.

| From round | Who | What it does |
|---|---|---|
| 2, 4, 7, 12, 18, 26 | The colours candy shells, mango and milk, peppermint, cotton candy, raspberry truffle, galaxy | For ordinary jellies, bunnies and octopuses |
| 3 | Roulade | Ordinary. Every slice is a spiral |
| 5 | Egg | In the place of a bear: slow, heavy, always full of honey, which is its yolk |
| 8 | Avocado | Ordinary. Has a stone |
| 10 | Cat loaf | Ordinary. Every slice is a cat |
| 15 | Moon jelly | A pattern of its own, `bloom`: three or four rise straight up side by side, each a little later |
| 22 | Layer cake | Ordinary |
| 30 | Planet | In the place of a giant: stays long and takes many cuts. Has a hot core, but no honey |

In shells and in moulds that have a colour of their own there is no pocket. When a wave wants a filled jelly, an old one takes it. With all of them about a third of what flies is new, and rounds last as long and bring as much as without them.

What shines is a gift and costs nothing when it falls. The three rare things (golden duck, two hearts, a parade of all animals) come out of a bag: exactly one in every 15 waves, so nobody waits for one that never comes.

**The burr** is the opposite of jelly: hard, matt, dark with glowing tips, full of thorns, and it does not wobble. The silhouette alone has to tell it, also on a small phone and to the colour-blind. It flies in front of everything else, so nothing ever hides it. It sleeps for the first 0.6 seconds after it enters: whoever cuts it then breaks it, and nothing happens. An eye and a hand need that long to call off a stroke. The event `awake` tells when it counts. Before that, with 0.3 seconds, half of all burr hits were no mistake of the player. When it is hit it falls to pieces that are gone after 0.4 seconds.

## Points

| | |
|---|---|
| First cut through a jelly | 10 |
| Cutting pieces | 2, 3, 4, 5, 6, and nothing after the seventh cut of one jelly. What is too small to be cut bursts, and pays nothing |
| Clean cut (the smaller half is 41% or more) | 3, 6, 9, 12, 15 for clean cuts in a row |
| Line: jellies in one stroke | 30, 90, 200, 400, 700 for two to six |
| At the last moment, on the way down | 25 |
| Weightless: strokes in a row that each open a whole jelly | 15 more with each, up to 90. A stroke that hits nothing ends the row |
| Weightless: cutting pieces | 1, and it neither raises the row nor ends it |
| Caught by the star | Like a line of as many |

A blade that stays down starts a new line after 0.3 seconds without a jelly. When it is lifted, the line is paid at once.

Liquid fills the meter when a cut opens the pocket, whether that is the first cut or a later one. A cut beside the liquid fills nothing. A line outside of weightless fills it by 3% for each jelly after the first, or it would be best never to wait for one.

**Words** are few: Threaded, Skewered, Kebab and Whole tray for lines of three to six, Butter for six clean cuts in a row, Phew, Carved, Full sky for four caught, Clear sky, Quack!, Sweethearts, Best yet.

## Weightless

- It lasts 4.6 seconds, and one more for each whole jelly in the air when the star is cut, up to five.
- What hangs there is safe. No heart can be lost, also not when all of it falls afterwards.
- All burrs that fly when the star is cut burn out, and none that has left comes back.
- Aiming pays, swinging does not, and cutting the pieces that hang everywhere does no harm: see the points above.
- The oldest pieces shrink away when there are more than 18, or 12 on a phone, and pieces drift to the back. So the next whole jelly is easy to find.
- Jellies come in as figures: a line, a bow, a zigzag. They hang still, so that one can see the stroke before one makes it. From the second time on a burr hangs beside the line. Whoever cuts it ends weightless at once.
- The last 1.7 seconds begin with a sky as full as it gets, and then nothing new comes. Who leaves no whole jelly gets a heart back, or 150 points if none is missing. It needs 15 cuts at least.
- Then everything falls out of the picture, and the sky stays empty for about 0.6 seconds before the next wave.
- Liquid counts already for the next time, but only 20% of it.

That makes it something to long for with one heart left, to plan for while the meter fills, and to be good at.

## Hearts, and why losing is fair

There are three. A whole jelly that falls costs one, and so does a burr that is cut. Nothing else does.

- After a lost heart nothing costs another for 1.3 seconds. One mistake is one heart.
- After it the world takes a breath. That is the same for everybody and always, so it is no secret help.
- Before a wave flies, `fair.ts` looks for an order in which one hand gets everything in it and in what is still in the air, with 0.34 seconds for each stroke and the way to the next. Each jelly has 0.45 seconds with no burr near it. A pattern without such an order is written anew, and a wave that does not go together with what still flies has to wait. Star waves and the rare ones are not asked in the game. A test asks them.

## The director

`director.ts` writes each wave from the seed, its number and the heat. The heat goes up with every wave: by 0.4 of a step when a heart was lost in it, by one when not, and by more when most of it was cut in lines, so that good players soon get to where it is interesting. It never goes down, and nothing else follows the player. It sets how many come, which patterns, how many burrs, how short the pauses are, and whether the next wave waits until the last one is gone.

**Each set of six waves has a face** (`SETS`): two patterns that take turns in it, two shapes and two or three colours for the ordinary jellies. So one knows its patterns by the end of it, and could say what a round was like. The fourth wave of a set is any other, animals and giants keep their looks, and the next set never has the same patterns. At the very start there are too few patterns to leave any out. Rounds last as long as without it.

Nobody waits for the clock with an empty picture: when the last whole jelly is cut, the next wave enters 0.3 seconds later. Who cuts the last one of two waves in a row before it is at the top gets the next wave while two whole ones still fly, and so makes a storm. The rest after a set of six, and after a lost heart, stays.

The world runs at 0.84 of its speed at first and at 1.08 at full heat. After that only the speed goes on growing, up to 1.45. That ends the round of a master.

In the mode `daily` the heat depends on the number of the wave alone. The waves are the same for everybody. Only the star waves and the figures in the sky depend on when somebody is weightless. The first go at a day counts, once it is over. Others are practice: they break no records and change nothing. `records.weekOf(today)` has the last seven days.

## Always one next thing

`steps.ts` is a ladder of 24 small feats. They bring nothing and lock nothing. Each shows something that one might not find out by oneself: that a sleeping burr can be broken, that the star burns burrs, that it can be the end of a line, that quick hands make a storm. One is always next. Each counts whenever it is done, but only the one that is next is told in play. Old records count for what they prove.

Played round after round in one memory, with circles and by hands that do not know what is next:

| Done after | 1 round | 3 | 10 | 30 |
|---|---|---|---|---|
| Child | 2 | 5 | 7 | 9 |
| Beginner | 6 | 8 | 11 | 14 |
| Average | 12 | 14 | 16 | 17 |
| Good | 18 | 20 | 21 | 22 |

A line of six comes once in 5 to 50 rounds of the best hands, and nobody made of code ever plays the round of the day by itself.

## What different players do

- **A beginner** cuts one jelly at a time and later than they could. They lose hearts to waves of four and more.
- **A good player** leads one stroke through three or four, holds the star until the sky is full, and clears the sky.
- **A master** should also hold back jellies for a longer line, keep cuts clean inside of lines, and know from the first two silhouettes what the whole wave will be.

## Players made of code

`src/game/players.ts` has players that see late, have one hand that needs time to travel, and miss. The more is in the air, the worse all of that gets.

| | Sees after | Lifts and moves | Is off by | Jellies in a stroke | Forgets a burr |
|---|---|---|---|---|---|
| Beginner | 0.44 s | 0.32 s | 7.5% of half the height | 1 | 25% |
| Average | 0.31 s | 0.23 s | 5.2% | 2 | 7% |
| Good | 0.25 s | 0.16 s | 3.4% | 4, waits for 3 | 2% |
| Greedy | 0.25 s | 0.16 s | 3.4% | 6, waits for 4 | 3.5% |

They play in the real arena, with real jelly and the real blade, 24 rounds each on a phone and on a computer, as somebody whose rounds usually end like that. These are guesses about people, not measurements of them.

![Length of rounds, points, and hearts lost per pattern, on a phone](rules-curves.png)

Medians on a phone held upright, with a computer screen in brackets:

| | Beginner | Average | Good | Greedy |
|---|---|---|---|---|
| Seconds | 51 (53) | 126 (81) | 257 (187) | 216 (125) |
| Points | 1845 (1293) | 8667 (3700) | 32175 (20744) | 29138 (14565) |
| Weightless in a round, mean | 1.4 (1.1) | 4.8 (2.4) | 10.3 (6.4) | 8.3 (4.1) |
| First weightless after | 21 s (25) | 13 s (16) | 15 s (16) | 16 s (16) |
| Jellies caught by the star, mean | 2.4 (2.3) | 1.7 (1.8) | 3.3 (3.7) | 3.5 (3.4) |
| Points in one weightless, mean | 838 (735) | 922 (877) | 1963 (1970) | 2058 (1897) |
| Points made weightless | 56% (59%) | 51% (53%) | 64% (64%) | 60% (59%) |
| Sky left clear, share of times | 33% (11%) | 85% (62%) | 98% (93%) | 97% (90%) |
| Hearts lost to burrs | 10% (7%) | 6% (13%) | 3% (2%) | 3% (10%) |
| Nothing whole to cut, outside of weightless | 18% (20%) | 15% (15%) | 16% (16%) | 17% (16%) |
| Five or more whole ones at once | 2% (1%) | 5% (7%) | 9% (13%) | 12% (14%) |

With so few rounds a median can be off by a tenth or more.

**Several ways of playing lead somewhere.** The same good hand, 16 to 24 rounds for each way, points in a round and in one weightless:

| | Phone | Computer |
|---|---|---|
| One jelly after the other, leaves the pieces | 30684, 2242 | 23139, 2343 |
| One after the other, cuts all pieces too | 31452, 2065 | 17690, 1974 |
| Waits for lines, leaves the pieces | 29535, 2132 | 23650, 2204 |
| Waits for lines, cuts most pieces (Good) | 32175, 1963 | 20744, 1970 |

Before a piece kept the row, cutting pieces cost half of all points in weightless (1091 against 2166 on a phone), and who left the pieces alone made 41,000 points in a round on a phone, against 22,000 to 25,000 of who did not.

- **Swinging does not pay.** The good hand that swings blindly as soon as nothing falls makes 722 points in one weightless on a phone, 37% of what it makes by aiming, and 1328 on a computer, 67%. Who swings all the time and looks at nothing lasts 24 to 29 seconds and makes 1180 to 1348 points, on a phone two thirds of a beginner's.

These were found with the arena made of circles (`flat.ts`), which plays hundreds of rounds in a second:

- **Holding the star pays.** The good player who cuts it at once makes 23% fewer points in a round on a phone, and 13% fewer on a computer.
- **Skill beats luck.** (Measured before 23 December.) In one round each, the average player beats the beginner in 100% of pairs, and the good one beats the average one in 99.8%. Of the spread within one skill, the waves explain 4 to 9%. The rest is the hand.
- **Holding the star pays.** The good player who cuts it at once makes 21% fewer points in a round on a phone, and 15% fewer on a computer.
- **Nothing is impossible.** A test lets one hand follow the order from `fair.ts` through 2376 waves on three shapes of picture. It gets every jelly and touches no burr. (What follows was measured before 23 December. Since then 100 more such rounds had none that ended.) A player that makes no mistakes, but does not know what comes, was stopped after 400 seconds in each of 600 rounds and was still alive in all of them. It lost 87 hearts in 147,000 waves, 26 of them to burrs and 61 to jellies that fell. 76 of the 87 went after 200 seconds, and 74 on the wide screen.
- **The arena's limits.** Never more than six whole ones at once, burrs included.

## To tune it

- `play-flat.html` is the game made of circles: `npm run dev`, then open it. `?phone` makes the picture narrow, `?mode=first` or `?mode=daily` chooses a round, `?seed=7` its waves, and `?bot=good` watches a player made of code.
- `node bench/rules-real.mjs 24 phone` prints the numbers above from the real arena, in about a minute. `--who wild,swinger,child` plays others, `single,mincer,liner` are other ways of the good player, and `--new` plays as somebody who has played no ordinary round yet.
- `node bench/rules.ts 500 phone` does the same with circles in seconds, also with `computer`, with `first` or `daily` after it, or with `--perfect`. Tune with this one, and look at the real one before you believe it.
- `node scripts/round.mjs --who good --size 390x844` takes pictures of the whole game while such a player plays it.
- `--json rounds.json` keeps the rounds, and `node bench/rules-picture.mjs rounds.json` draws the picture.

## What code cannot tell

These players show how long rounds last, whether skill counts and whether anything is impossible. They do not know whether a cut feels good, whether a wave is beautiful, whether one sees that the star is worth holding, whether losing stings or makes one laugh, or whether one wants another go. Nobody has played these rules by hand yet.
