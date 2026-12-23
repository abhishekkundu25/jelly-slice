# Architecture

This is the engine under the game: jelly, its cuts and its liquid. It comes from Jelly Lab, a toy with jelly on a table, of which the solver for the table, the tools and the timeline are gone. What moves jelly in the air, and what is otherwise there, is in [arena.md](arena.md).

`src/core/types.ts` is the contract between the parts. Read it first.

## Model

- A body has a fine **surface mesh** (what you see) embedded in a coarse **lattice** of cubic cells (what physics moves). Each surface vertex stores its cell and trilinear coordinates, so moving 8 nodes moves the vertices inside.
- A **cut** clips the surface mesh along a plane evaluated in world space, against the current deformed shape. It closes both sides with cap triangles. It does not split lattice cells. Cells that the plane crosses are duplicated, one copy per side, with `fill` reduced to the volume on that side (virtual node method). The cut looks exact and the physics stays well conditioned.

## Colours and fruit

A flavour with several colours has a `Pattern` (`src/render/flavours.ts`), a formula in the rest space of the mould. No mesh or texture holds it, so a cut shows the colours that were inside all along.

A ray through jelly needs the mean colour along its way. The colours lie in eight bands that repeat, and the shader has the running sums of those bands, so the mean over any stretch is one subtraction (`src/render/shaders/medium.glsl`). That is exact, needs no samples along the ray, and costs the same for one band or a hundred. A fruit has its bands as rings around the vertical. Seeds are ellipsoids in a grid of cells that the ray walks through.

## Liquid

The game uses the liquid as it is in the sky, with the size of its particles given (`JellyArena`). What is said here about the table, its puddles, cups that hold and the thermostat is still in the code but not in the game.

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
- Without a worker, before it is ready, or when it falls silent, all liquid is worked out in the page.

`src/liquid/thermostat.ts` chooses how large the particles are, so that loose liquid and its surface fit a slow device: a machine that needs more than 12 ms of a frame with the smallest ones gets larger ones that need about 7 ms, or 9 ms on a thread of its own. A few steps of a hidden pour, after the first jelly is filled, tell what a particle costs. Real pours correct that. The size changes only while there are no particles. The compiled code knows one size: `Loose.refine` gives it everything in larger units of length and time instead. A snapshot remembers its size. While liquid takes more than its share of the page's time and larger particles would help, the governor does not lower the quality of the picture. Without a thermostat, as in tests, particles always have the smallest size.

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

How thick each liquid is stands in `kinds.ts`. Physics uses the lattice of the solid jelly, in which the cells with liquid are softer (`Lattice.liquid`).

## Parts

| Directory | Owns |
| --- | --- |
| `src/geometry` | Moulds, voxelising, embedding, surface deformation, cutting |
| `src/physics` | How firm jelly is, and the order in which its cells are solved |
| `src/arena` | Everything that flies, the blade |
| `src/liquid` | Everything that runs |
| `src/render` | Sky, lighting, jelly and liquid |
| `src/game` | Rules |
| `src/ui`, `src/show`, `src/sound` | What is around and over the picture |
