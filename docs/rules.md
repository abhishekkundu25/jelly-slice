# The rules

What makes one want one more go, why it is built so, and what players made of code say about it. All numbers are in [`src/game/tuning.ts`](../src/game/tuning.ts).

## The loops

**Ten seconds.** A wave comes up in a shape. You see the shape, find the stroke that goes through it, and cut. The halves hang for a moment and can be cut again. Then the next shape comes. Every pattern has a moment in which one stroke, straight or bent, goes through all of it, and to know that moment is what you learn.

**Half a minute.** Liquid fills the meter. When it is full, a star comes up first and the other jellies follow one by one. Now you choose. If you cut the star at once, weightless is short. If you let the sky fill up first, it lasts nearly twice as long and pays for every jelly caught. If you wait too long, the star is gone and comes again two waves later.

**A round.** One to four minutes. Waves come in sets of six that swell and ebb, with a pause after each. It ends with the third heart. The next jelly can be cut about one second after a new round starts.

**A week.** First you see that animals have habits, then you know the moment of each pattern, then you hold the star, then you leave weightless with an empty sky every time. There are four records: score, longest line, most cuts in one weightless, and clean cuts in a row. The round of the day has the same waves for everybody. Nothing is locked, nothing runs out, and nothing is lost by staying away.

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
| Star (`rainbow`) | Starts weightless. Nothing else is a star or has all the colours |
| Burr | Must not be cut |

What shines is a gift and costs nothing when it falls. The three rare things (golden duck, two hearts, a parade of all animals) come out of a bag: exactly one in every 15 waves, so nobody waits for one that never comes.

**The burr** is the opposite of jelly: hard, matt, dark with glowing tips, full of thorns, and it does not wobble. The silhouette alone has to tell it, also on a small phone and to the colour-blind. It does no harm in the first 0.3 seconds after it enters, because nobody can have seen it yet.

## Points

| | |
|---|---|
| First cut through a jelly | 10 |
| Cutting pieces | 4, 5, 6, 7, 8, and nothing after the seventh cut of one jelly |
| Clean cut (the smaller half is 41% or more) | 3, 6, 9, 12, 15 for clean cuts in a row |
| Line: jellies in one stroke | 30, 90, 200, 400, 700 for two to six |
| At the last moment, on the way down | 25 |
| Weightless: every cut | 1, 2, 3 up to 15, more with each |
| Caught by the star | Like a line of as many |

A blade that stays down starts a new line after 0.3 seconds without a jelly.

**Words** are few: Threaded, Skewered, Kebab and Whole tray for lines of three to six, Butter for six clean cuts in a row, Phew, Carved, Full sky for four caught, Clear sky, Quack!, Sweethearts, Best yet.

## Weightless

- It lasts 4.6 seconds, and one more for each whole jelly in the air when the star is cut, up to five.
- What hangs there is safe. No heart can be lost, also not when all of it falls afterwards.
- Jellies come in as figures: a line, a bow, a zigzag. They hang still, so that one can see the stroke before one makes it. From the second time on a burr hangs beside the line. Whoever cuts it ends weightless at once.
- The last 1.7 seconds begin with a sky as full as it gets, and then nothing new comes. Who leaves no whole jelly gets a heart back, or 150 points if none is missing. It needs 15 cuts at least.
- Liquid counts already for the next time, but only 40% of it.

That makes it something to long for with one heart left, to plan for while the meter fills, and to be good at.

## Hearts, and why losing is fair

There are three. A whole jelly that falls costs one, and so does a burr that is cut. Nothing else does.

- After a lost heart nothing costs another for 1.3 seconds. One mistake is one heart.
- After it the world takes a breath. That is the same for everybody and always, so it is no secret help.
- Before a wave flies, `fair.ts` looks for an order in which one hand gets everything in it and in what is still in the air, with 0.34 seconds for each stroke and the way to the next. Each jelly has 0.45 seconds with no burr near it. A pattern without such an order is written anew, and a wave that does not go together with what still flies has to wait. Star waves and the rare ones are not asked in the game. A test asks them.

## The director

`director.ts` writes each wave from the seed, its number and the heat. The heat goes up with every wave: by 0.4 of a step when a heart was lost in it, by one when not, and by more when most of it was cut in lines, so that good players soon get to where it is interesting. It never goes down, and nothing else follows the player. It sets how many come, which patterns, how many burrs, how short the pauses are, and whether the next wave waits until the last one is gone.

The world runs at 0.84 of its speed at first and at 1.08 at full heat. After that only the speed goes on growing, up to 1.3. That ends the round of a master.

In the mode `daily` the heat depends on the number of the wave alone. The waves are the same for everybody. Only the star waves and the figures in the sky depend on when somebody is weightless.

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

They play in an arena made of circles (`flat.ts`), 500 rounds each. These are guesses about people, not measurements of them.

![Length of rounds, points, and hearts lost per pattern, on a phone](rules-curves.png)

Medians on a phone held upright, with a wide computer screen in brackets:

| | Beginner | Average | Good | Greedy |
|---|---|---|---|---|
| Seconds | 54 (53) | 106 (93) | 207 (175) | 141 (112) |
| Points | 975 (843) | 4564 (3413) | 19158 (14083) | 13147 (8193) |
| Weightless in a round, mean | 1.2 (1.1) | 3.1 (2.6) | 6.7 (5.2) | 4.2 (2.8) |
| First weightless after | 23 s | 19 s | 19 s | 21 s |
| Then every | 37 s | 30 s | 28 s | 30 s |
| Jellies caught by the star, mean | 2.4 | 2.0 | 3.9 | 3.7 |
| Points made weightless | 46% | 48% | 61% | 56% |
| Sky left clear, share of times | 17% | 61% | 90% | 90% |
| Hearts lost to burrs | 10% | 17% | 11% | 7% |

- **Skill beats luck.** In one round each, the average player beats the beginner in 100% of pairs, and the good one beats the average one in 99.8%. Of the spread within one skill, the waves explain 4 to 9%. The rest is the hand.
- **Holding the star pays.** The good player who cuts it at once makes 21% fewer points in a round on a phone, and 15% fewer on a computer.
- **Leading a stroke pays.** With one jelly in each stroke the same player lives longer and still makes 17% fewer points.
- **Waiting for a line does not pay for them.** It brings 6% more points in a minute, but shorter rounds, and 26% fewer points in all.
- **Scribbling does not pay.** A blade that goes up and down without looking lasts 21 seconds and makes a third of a beginner's points.
- **Nothing is impossible.** A test lets one hand follow the order from `fair.ts` through 2376 waves on three shapes of picture. It gets every jelly and touches no burr. A player that makes no mistakes, but does not know what comes, was stopped after 400 seconds in each of 600 rounds and was still alive in all of them. It lost 87 hearts in 147,000 waves, 26 of them to burrs and 61 to jellies that fell. 76 of the 87 went after 200 seconds, and 74 on the wide screen.
- **Dead time.** A good player has no whole jelly in the picture for 10% of the time, a beginner for 18%. The longest such pause is about 1.6 seconds, mostly between sets, and pieces fly in it.
- **The arena's limits.** Never more than six whole ones at once, burrs included.

## To tune it

- `play-flat.html` is the game made of circles: `npm run dev`, then open it. `?phone` makes the picture narrow, `?mode=first` or `?mode=daily` chooses a round, `?seed=7` its waves, and `?bot=good` watches a player made of code.
- `node bench/rules.ts 500 phone` prints the numbers above, also with `computer`, with `first` or `daily` after it, or with `--perfect`.
- `--json rounds.json` keeps the rounds, and `node bench/rules-picture.mjs rounds.json` draws the picture.

## What code cannot tell

These players show how long rounds last, whether skill counts and whether anything is impossible. They do not know whether a cut feels good, whether a wave is beautiful, whether one sees that the star is worth holding, whether losing stings or makes one laugh, or whether one wants another go. Nobody has played these rules by hand yet.
