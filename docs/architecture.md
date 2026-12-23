# Architecture

This is the engine as Jelly Lab has it, with jelly on a table. What the game does otherwise, in the air, is in [arena.md](arena.md).

Jelly Lab is a browser toy: one table, wobbling translucent jelly, and tools to poke, grab, slice, tear, smash and rewind it. The goal is a believable material. A viewer should think of real gelatin, and playing with it should feel satisfying.

`src/core/types.ts` is the contract between the parts. Read it first.

## Model

- A body has a fine **surface mesh** (what you see) embedded in a coarse **lattice** of cubic cells (what physics moves). Each surface vertex stores its cell and trilinear coordinates, so moving 8 nodes moves the vertices inside.
- A **cut** clips the surface mesh along a plane evaluated in world space, against the current deformed shape. It closes both sides with cap triangles. It does not split lattice cells. Cells that the plane crosses are duplicated, one copy per side, with `fill` reduced to the volume on that side (virtual node method). The cut looks exact and the physics stays well conditioned.
- **Welds** join the two copies of each duplicated node at zero distance. A knife cuts the body when the blade first touches it, then releases welds as the edge moves down. A half-finished cut stays joined below the edge.
- A **tear** is the same cut with a rough plane, placed where physics reports overstretch.

## Colours and fruit

A flavour with several colours has a `Pattern` (`src/render/flavours.ts`), a formula in the rest space of the mould. No mesh or texture holds it, so a cut shows the colours that were inside all along.

A ray through jelly needs the mean colour along its way. The colours lie in eight bands that repeat, and the shader has the running sums of those bands, so the mean over any stretch is one subtraction (`src/render/shaders/medium.glsl`). That is exact, needs no samples along the ray, and costs the same for one band or a hundred. A fruit has its bands as rings around the vertical. Seeds are ellipsoids in a grid of cells that the ray walks through.

## Liquid

`src/liquid` holds all liquid. It counts volume, and passes it on between three forms:

- **In a pocket** (`pocket.ts`, `air.ts`). The pocket is up to three ellipsoids melted together (`src/geometry/core.ts`), and stays a formula even after a cut. Each piece keeps the points of the pocket that lie in it, and a volume. In a closed pocket, or in a cup that holds it, that is all, plus the air above: one curved surface that is a level under gravity and an ellipsoid without it, and goes over from one to the other. The air swings, drifts and wobbles as a few damped springs. The surface is where enough of the points lie below, so it always holds the right volume. The shader finds the wall and the surface for each pixel, and looks in through an open cut (`src/render/shaders/core.glsl`).
- **Loose** (`index.ts`, `loose.ts`). Once liquid can get out of a cut, all of it in that pocket becomes particles, in the places where it was, and the pocket is hollow. `native/loose` moves them: see below. When what is left lies still and a level would hold, the pocket takes it in again. Every piece of jelly that is cut from a mould is a wall for them, by the cuts that made it (`Piece.sides`). Inside a pocket they are shown by how full the corners of a small grid are (`inside.ts`), which the shader reads from a uniform block, because a mesh in there would hide the jelly behind it. `native/skin` finds their surface, and only what stands out of the opening is drawn. While all particles are in use, an opening trickles instead.
- **On the table** (`puddle.ts`). A grid of depths follows the thin film equation, with a depth below which the liquid stands. It goes around jelly.

`native/loose` is a small WebAssembly module of its own (`node native/loose/build.mjs`). It moves up to 4096 particles by smoothed particle hydrodynamics:

- Thickness is a drag between neighbours, solved for the end of the step, so honey needs no shorter steps than syrup. Thick liquid moves in lumps, so each round of the solution also finds how lumps about four particles wide move (`lumps.rs`). That takes 3 to 5 rounds instead of 8 to 14. What is left of the error never pushes or turns a drop that flies. Pressure keeps the density from growing, and starts from that of the last step, which lets a full pocket stand still.
- Particles pull on each other. Without gravity, a coarse grid also finds the area of the surface and makes it smaller, or drops would keep any shape.
- `lumps.rs` and `places.rs` hold what is not plain particle work: the speeds of lumps, where particles go when a pocket opens, and which of them are in an open pocket. A particle keeps its walls until it, or a piece, has gone far enough for others.
- A wall acts like liquid behind it that moves with it. Each mould is sampled once into a grid of distances. Cuts and pockets stay formulas. Liquid runs inside a pocket whose piece has `takes: false`.
- Where a thread gets thinner than a particle, a new one goes between two that part, and small ones that meet become one.
- Liquid in which nothing gets anywhere for half a second sleeps until a piece moves.
- What touches the puddle goes over into it bit by bit, and so does a coat on a jelly that is too thin to run.

All of that runs on a thread of its own while some liquid is loose. `Liquids` is the same code in both places. The app has a `RemoteLiquids` (`remote.ts`), which is an ordinary `Liquids` until the first cut of a pocket and then hands everything to a `Keeper` (`keeper.ts`, `worker.ts`):

- The page goes on with closed pockets and finds the poses of all pieces. It sends what happened in a frame as one letter (`messages.ts`), with the surfaces of the jelly that has moved. The worker answers with the surface of loose liquid, the grids of open pockets, the chart of the puddles and snapshots.
- An answer is read after the frame, so it is a frame old when it is shown. Liquid in a pocket is kept in the space of its piece, and is not late. Each vertex of the surface knows how fast it is and which one or two pieces it clings to (`native/loose/src/cling.rs`, `native/skin/src/carry.rs`), and `Skin.place` moves it to where it is by now.
- Letters have numbers, and answers from before a rewind or a new game do not count. A late worker gets fewer and longer steps.
- Without a worker, before it is ready, or when it falls silent, all liquid is worked out in the page. So do most tests. `tests/liquid.remote.test.ts` has a worker that is fast, late or dead.

[Loose liquid on another thread](research/liquid-offload.md) has the reasons and the measurements.

`src/liquid/thermostat.ts` chooses how large the particles are, so that loose liquid and its surface fit a slow device: a machine that needs more than 12 ms of a frame with the smallest ones gets larger ones that need about 7 ms, or 9 ms on a thread of its own. A few steps of a hidden pour, after the first jelly is filled, tell what a particle costs. (Another one, `src/app/pour.ts`, runs while the game loads, so that the engine has compiled everything before the first cut.) Real pours correct that. The size changes only while there are no particles. The compiled code knows one size: `Loose.refine` gives it everything in larger units of length and time instead. A snapshot remembers its size. While liquid takes more than its share of the page's time and larger particles would help, the governor does not lower the quality of the picture. Without a thermostat, as in tests, particles always have the smallest size. `?liquid` in the address shows what was chosen and what it costs, and a tap there tries the other sizes.

`native/puddle` is the module for the table (`node native/puddle/build.mjs`):

- It moves the liquid. Several steps become one when the puddle is calm.
- It makes the chart: a piece of the grid around the puddles, smooth, lifted where loose liquid touches it and carried on below jelly. The chart stays as it is until the change would move a reflection by about a pixel, so `Puddle.version` stays too, and nothing is drawn. When the liquid gets slower than anybody would see, it rests.
- It lists the tiles of the chart near liquid. Only there is the light drawn.

`src/render/pool.ts` turns the chart into maps: a smooth depth with slopes, the colour, and the light that the surface bends onto the stone. The table shader follows rays to this surface at half size (`shaders/puddle.glsl`), which is what jelly and tools show of it. `shaders/liquid.frag.glsl` draws puddles and loose liquid once more at full size over the finished jelly, alike, so that they blend where they meet. A table without puddles uses a shader that knows nothing of them.

`native/skin` is another small module (`node native/skin/build.mjs`), which makes a mesh of the particles for each picture. `src/liquid/mesher.ts` calls it, and `src/render/skin.ts` shows the mesh.

- Each particle spreads its volume over a grid of blocks with a smooth kernel, and the surface is where the sum is one half. A first round only tells each particle whether it is in a drop, a thread, a sheet or deep inside. In the second it is as much heavier as keeps the volume of such a shape.
- A wall gives a surface of its own, and each of the two is cut off where the other begins. The solver takes jelly for flatter than it is, so the vertices of the jelly first move the walls to where they show.
- A particle that no other comes near is a ball, cut off at a wall.
- The lists of the module go to the GPU as they are.

How thick each liquid is stands in `kinds.ts`. Physics uses the lattice of the solid jelly, in which the cells with liquid are softer (`Lattice.liquid`). The timeline keeps a snapshot of all liquid with its frames.

## Loading

While the page loads, a bear of glass stands on the table and fills with the first jelly. `index.html` draws it from four pictures that the renderer has made: the table, the glass bear, the jelly bear and the light that falls through it. They lie exactly where the renderer draws the same things, in a window of any shape, so the change to the real jelly cannot be seen.

`node scripts/loading.mjs` makes the pictures again and writes them into `index.html`, with the heights of the liquid in each part of the bear. Run it when the first jelly (`src/core/first.ts`), its mould, the table, the light, the look of jelly or the camera at the start have changed. If the mould has changed, change the ellipsoids in `dev/loading.ts` too. The pictures add about 52 kB to the compressed page.

- **Motion.** The start of the app blocks the main thread for up to a tenth of a second at a time, and longer on a phone. So everything that moves is an animation of a transform or an opacity that is known in advance, and the browser goes on with it alone. The number is a list of all numbers that moves behind a window.
- **Truth.** `vite.config.ts` writes the sizes of the files into the page, and from the files that are here the page knows how long the rest takes. After that `src/main.ts` calls `next` before each part of the start, and `src/app/loading.ts` weighs the parts by what they cost. The bear gets to the top only when the game takes input and has drawn its first picture. If you add work to the start, measure it and give it a weight.
- **Order.** The browser compiles all shaders at once while the page does other things, so `createStage` sends them off and `stage.warmUp` comes late. The worker makes the first jelly and the endless sounds.
- **The change.** The jelly stands still until the pictures are gone, or until somebody presses something. `node scripts/press.mjs` tests that a press in that moment holds the jelly.

## Time

`src/app/timeline.ts` keeps node positions 30 times per second, up to 45 seconds or 96 MB, whichever comes first. Frames in which nothing moved are left out. Rewinding interpolates between frames and does not step the physics.

A cut makes new bodies and never changes the old one, so the timeline keeps the old bodies. When it goes back past a cut, `physics.restore` puts the same body back at rest and the pieces go.

## Gadgets

The black hole, the grinder and zero gravity implement `Gadget` (`src/app/gadget.ts`). Unlike a tool, a gadget stays in the scene while the user works with something else. While time runs backwards a gadget gets `dt` 0 and must leave the jelly alone.

## Parts

| Directory | Owns |
| --- | --- |
| `src/geometry` | Moulds, voxelising, embedding, surface deformation, cutting |
| `src/physics` | Solver, contacts, grabs, welds, tear detection |
| `src/render` | Scene, lighting, jelly shading, tool models, juice and droplets |
| `src/ui` | Controls and layout |
| `src/audio` | Synthesised sound |
| `src/app` | Tools, input, frame loop, wiring |

Physics does not import render. Render does not import physics. The app connects them.

## Frame budget

60 fps with one full-size body, and 60 fps with 12 pieces that came from it, on an Apple M-series laptop. Physics gets 6 ms, surface deformation 2 ms, a frame with a cut 16 ms.

`src/app/governor.ts` watches the frame rate in the Auto setting. When frames stay slower than 48 fps for 1.5 seconds it lowers the quality one step (high, medium, low) and does not raise it again.
