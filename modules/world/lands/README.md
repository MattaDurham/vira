# Lands

Vira > [Modules](../../README.md) > [World](../README.md) > Lands

Open World and choose Lands, or follow `#lands/walk/carpentry`. More >
Open in own window opens `/lands.html` without the rest of the desktop. The
standalone view remembers a walking position in this browser. A direct
carpentry link always starts on Maker Street.

## Getting around

The top bar keeps five buttons in the same order. Map picks a destination.
Search finds indexed saves. Library opens collections and folders. Results
returns to the current list. More holds saved places, models, the studio,
travel shortcuts, the wrist terminal and settings. Inside a room, its name
and the Display and Shelves controls appear below the bar.

Back returns to the previous list. Close or Escape returns to the scene.
A failed load leaves the previous results available. Retry repeats the
failed request. If an older server lacks the Library route, Library shows
indexed notes and media with a notice until Vira restarts. A missing
folder or source never redirects to all saves.

- Drag to turn, scroll to zoom and use WASD or the arrow keys. Hold Shift
  to walk faster. Touch users can steer with the left thumb, drag to look
  or tap a clear spot on the floor. Press E or select a doorway or exhibit.
- Map shows the doors on both sides of Relay Avenue, Maker Street and Tide
  Lane. Walk, ride a shuttle, drop in or fly above the city and select a
  building. Drive opens the cab. Steer on the roads and choose Step out to
  walk again. A service lift at each end of the roof garden connects the
  street to a passage below. Choose a floor from Map > Service lift.
- Under More > Camera, choose Reverse horizontal look or Reverse vertical look
  to invert either drag direction for mouse and touch. This browser remembers
  each choice. Keyboard movement, zoom and object rotation stay the same.
- More also controls rain and the hour. Sound starts only on request.
  Reduced motion skips travel animations. The renderer pauses offscreen.
  A list of saves remains available when WebGL is unavailable.

## Archive and Library

More > Search archive goes directly to the search room. Select a computer
on the left counter or choose More > Wrist terminal. Pick a collection and search
to refill the cabinets and board in the current room. From the street, the
wrist sends the results to the archive. An empty query browses a collection.
Use Display to approach the board or Shelves to see the cabinet.
Numbered trays open saves. Unnumbered
objects are decorative and can be turned for inspection.

Previous and Next on the board step through twelve results at a time and
cross page boundaries. Page Up and Page Down do the same. Open shows the
current group. Counter keys step through individual saves. Results
offers a page number for long jumps. The page size bounds the work needed
to furnish one room. There is no limit on the number of pages.

Library includes every readable configured vault tree, including ordinary
files outside the search index. Folder filters apply to the current folder.
Hidden and excluded directories and symbolic links stay out. The separate
collections cover indexed notes, tags, shared media, messages and mail,
Reader entries and People. Word and vector searches depend on their
respective indexes. Opening originals still depends on the provider.

## Model requests

Right-click a save, select Request a model in its details, or use Request
model on the terminal. Give it a search term and optionally a broader
subject. A dovetail joint can belong to joinery. Add working dovetail
installs a local two-piece study immediately. More > My models shows pending
requests and finished pieces. Open one to search either term, follow a related
model, revisit its source or request a more specific piece. View shelf
goes straight to its tray. Matching saves also use the new models.

Save request writes only to the private studio database. Build with Vira
is a separate action that sends the name and description to the configured
model with tools disabled. The source reference stays local. Failed builds
keep the request and any previous design.

A local session using the same instance can list pending requests with
`python -m server.landmodels requests` and install a completed model with
`python -m server.landmodels finish ID FILE`. Keep the private JSON file
out of version control. The default revision is zero. For a replacement,
supply the current revision with `--revision N`. Reopen My models to refresh.

```json
{"parts":[{"shape":"box","size":[2,1,1],"center":[0,0.5,0],"color":"#934627"}]}
```

Use 1 to 200 boxes, spheres, cylinders, rings or cones, with singular shape
names. Size gives full XYZ dimensions before optional `rotation` in degrees
around X, then Y, then Z. Y points up, Z toward the viewer. Cylinders and
cones stand on Y. Rings lie in XY. Use consistent units. Lands scales the
finished model to its tray.

## Finding things

Each page holds up to 36 saves. The initial workshop alternates among the
nine jobs to keep rarer topics in view. Results includes the next and
previous pages. Results > Explore includes tours, Surprise me and the
workshop collection when available.

Select a tool, print or model to inspect its save. A series opens together
as tiles. The screen or rear board shows up to twelve posts at a time.
Select a tile to read it, or use All to see the whole page for that display.
The numbered ranges in this view put another set on the screen. Results >
Tiles shows the full results page, including matches in other rooms.
Use the plus and minus controls to change tile size. Use the wheel or
pinch to zoom in the room. Keyboard + and - zoom and 0 resets the lens.

Physical displays use only the current room's results. A tool can be
matched by title, tags, indexed excerpt or matched caption. A photo can
stand for a series. Threads connect overlapping groups or shared topics.
Blueprints are projected from the built-in studies and illustrate a method
without estimating dimensions from an image. The bench, bending jig and
cabinet have working studies for supported techniques. Select Walk closer
to approach a station, or Next save to change its example.

Other destinations group techniques, materials, tools, objects and
problems. Recurring tags can claim eleven additional storefronts.
A collection keeps its address while at least three readable notes share
its tag. Map > Browse tags also accepts a typed tag. The
Archives can filter indexed memories by year.

Open Search or press / to change what is on view. Choose the collection
and mode, then press Enter or select Search to submit. The search modes use only connected, indexed material.

- Ideas looks for concepts in a question. It falls back to Words and then
  Meaning for questions outside the city vocabulary.
- Words searches indexed chunks, titles and note tags. Meaning compares a
  local text embedding with indexed text.
- Visual compares a description to indexed frames and media previews.
  Use photo compares a temporary query picture locally with SigLIP.
  The reference image is never added to the library.
- Select a result to inspect it, visit its physical station or walk the
  populated stops in sequence. Matching doors light up. Follow the ideas
  on one save to see other evidence from the same source or other sources
  that share a concept. Saved places repeat a search in this browser.

Only a caption or visual match presents a still as evidence for a searched
clip. Text hits show the relevant excerpt. Use Watch from here when a deep
link is available, or open the original. Locally available indexed videos
can play on the station surface. External clips open at their source.
Coverage depends on the actual frames, captions, transcripts and vectors
available in the connected indexes.

## Projects

Bring to studio keeps the selected source and frame or text reference.
Arrange the references on a board, compare two, add notes, and build a
scale model from rectangular parts. Dimensions and offsets are millimetres
and rotations are degrees. Save project writes to this Vira instance.
Unsaved drafts remain in the page until it is reloaded. A stale version
cannot overwrite a newer project. Visit studio puts the saved model on a
physical worktable. Reopening a reference checks current source access.

## Local data and checks

`server.landgraph` derives a private SQLite index from Vira's existing
note and shared-media indexes. Opening Lands enables the first build.
Vault scans schedule incremental work, a daily catch-up for late captions
and a weekly full review. Map > Refresh index requests an incremental pass.
Originals stay with their existing providers. The city and studio databases
are separate, so rebuilding the index leaves the projects intact.

Run `.venv/bin/python -m unittest tests.test_lands` for the server and
`node tests/lands_models.mjs` for the physical studies, navigation and Library fallback.
For a manual check, enter a shop, inspect a result, follow a connection
to another district, bring a frame to a project, save, and reopen it.
Resize during a walk and verify that the camera stays in place.

## Art sources

The building kit, street, studies and lighting are procedural. The following
[Poly Haven](https://polyhaven.com/) assets are [CC0](https://polyhaven.com/license).
Each source is available at `https://polyhaven.com/a/<asset name>`.

- Surface maps use the names in `static/lands-art`. The `-n` files use
  the corresponding OpenGL normals. `wet.webp` is asphalt_02 roughness.
- `props.glb` contains simplified static meshes and compressed textures
  from the following 1K glTF downloads.

  barrel_03, bench_vice_01, cardboard_box_01, concrete_road_barrier,
  cross_pein_hammer, desk_lamp_arm_01, drawer_cabinet, drill_press_01,
  exterior_aircon_unit, fire_hydrant, garden_gloves_01,
  garden_hose_wall_mounted_01, hand_plane_no4, handsaw_wood,
  industrial_caged_sconce, industrial_storage_cart, industrial_wall_lamp,
  measuring_tape_01, metal_stool_01, metal_tool_chest, metal_toolbox,
  metal_trash_can, potted_plant_01, small_oil_can_01, spray_paint_bottles,
  tool_cart, trashbag, utility_box_02, wall_clock, wooden_broom,
  wooden_crate_02, wooden_hammer_01, wooden_ladder.

- `districts.glb` uses the same conversion for these assets.

  adjustable_wrench, binder_notebook, boombox, ceramic_vase_01,
  classic_laptop, dining_chair_02, electric_stove,
  filmstrip_projector_8mm, food_apple_01, garden_sprinkler_01,
  hanging_industrial_lamp, hanging_picture_frame_01,
  industrial_microscope, lantern_chandelier_01, metal_office_desk,
  mid_century_lounge_chair, modern_arm_chair_01, modern_ceiling_lamp_01,
  modern_coffee_table_01, old_drill_press, planter_box_01,
  portable_welding_cart, pot_enamel_01, potted_plant_02, potted_plant_04,
  power_box_01, security_camera_01, standing_picture_frame_01,
  street_lamp_01, vintage_hand_drill, vintage_radio_transceiver,
  vintage_suitcase, vintage_video_camera, wooden_bookshelf_worn,
  wooden_cutting_board.

## What lives here

<!-- moduletree:begin - generated by `python -m server.moduletree index --write` from module.json; edit the manifest, not this block -->

**Reads from:** [Find / Notes](../../find/notes/README.md), [Find / Media](../../find/media/README.md), [Find / Ask](../../find/ask/README.md), [Reader / Rooms](../../reader/rooms/README.md), [Reader / Queue](../../reader/queue/README.md), [People / CRM](../../people/crm/README.md), [Models / Backends](../../models/backends/README.md)

**Feeds:** no other module directly

### Files (48)

**Server**

| File | What it is |
|---|---|
| `server/landgraph.py` | Private city index derived from already indexed passages, captions and media. |
| `server/landlibrary.py` | Browse connected libraries in a room, independently of the concept index. |
| `server/landmodels.py` | Private Lands model requests and data-only geometry, shared with local sessions. |
| `server/landroutes.py` | City, image queries and private, versioned studio workspaces for Lands. |
| `server/lands.py` | Walkable search results from the existing note and shared media indexes. |

**Frontend**

| File | What it is |
|---|---|
| `static/lands-archive.js` | The catalogue lives in the occupied room. |
| `static/lands-art/asphalt_02-n.webp` |  |
| `static/lands-art/asphalt_02.webp` |  |
| `static/lands-art/concrete_wall_004-n.webp` |  |
| `static/lands-art/concrete_wall_004.webp` |  |
| `static/lands-art/districts.glb` |  |
| `static/lands-art/painted_metal_shutter-n.webp` |  |
| `static/lands-art/painted_metal_shutter.webp` |  |
| `static/lands-art/props.glb` |  |
| `static/lands-art/rough_wood-n.webp` |  |
| `static/lands-art/rough_wood.webp` |  |
| `static/lands-art/rusty_painted_metal-n.webp` |  |
| `static/lands-art/rusty_painted_metal.webp` |  |
| `static/lands-art/wet.webp` |  |
| `static/lands-art/wood_floor_worn-n.webp` |  |
| `static/lands-art/wood_floor_worn.webp` |  |
| `static/lands-art/wood_table_worn-n.webp` |  |
| `static/lands-art/wood_table_worn.webp` |  |
| `static/lands-art/worn_brick_wall-n.webp` |  |
| `static/lands-art/worn_brick_wall.webp` |  |
| `static/lands-artifacts.js` | Private catalogue of requested miniatures. |
| `static/lands-city.js` | City directory and journeys. |
| `static/lands-design.js` | Shared millimetre model for the project editor and the physical model table. |
| `static/lands-displays.js` | A contact sheet, physical prints and miniature studies. |
| `static/lands-districts.js` | Street and room construction. |
| `static/lands-exhibits.js` | Bind a room to its own evidence. |
| `static/lands-library.js` | Fetch a Lands page before replacing the current room or its history. |
| `static/lands-life.js` | The raincoats and transit shells are lofted from measured sections. |
| `static/lands-light.js` | Static shadow atlas, planar wet street, rain and a small HDR finishing pass. |
| `static/lands-map.js` | Streets run east to west. |
| `static/lands-miniatures.js` | Small casts for the archive. |
| `static/lands-models.js` | Working timber studies for saved techniques. |
| `static/lands-scene.js` |  |
| `static/lands-street.js` | Dockside. One continuous set in metres. |
| `static/lands-studio.js` |  |
| `static/lands-terminal.js` | A left forearm, glove and wrist computer in camera space. |
| `static/lands-transit.js` | Three elevations connected by lifts on the service roads. |
| `static/lands-window.js` | The same Lands view without the desktop's other windows or layout reload. |
| `static/lands.css` | Lands keeps controls at the edge of the street. |
| `static/lands.html` | Lands · Vira |
| `static/lands.js` | World > Lands. Library paths stay local, originals open only on request. |

**Tests**

| File | What it is |
|---|---|
| `tests/lands_models.mjs` |  |
| `tests/test_lands.py` | A small disposable vault, Atlas and shared-media index for World > Lands. |

### Routes (16)

Prefixes: `/api/lands`

- `GET /api/lands/city` (server/landroutes.py)
- `POST /api/lands/refresh` (server/landroutes.py)
- `GET /api/lands/discover` (server/landroutes.py)
- `POST /api/lands/picture` (server/landroutes.py)
- `GET /api/lands/projects` (server/landroutes.py)
- `GET /api/lands/projects/{project_id}` (server/landroutes.py)
- `POST /api/lands/reference` (server/landroutes.py)
- `PUT /api/lands/projects/{project_id}` (server/landroutes.py)
- `GET /api/lands/library` (server/landroutes.py)
- `GET /api/lands/message/{seq}` (server/landroutes.py)
- `GET /api/lands/models` (server/landroutes.py)
- `GET /api/lands/models/{key}` (server/landroutes.py)
- `GET /api/lands/models/{key}/source` (server/landroutes.py)
- `POST /api/lands/models` (server/landroutes.py)
- `POST /api/lands/models/{key}/build` (server/landroutes.py)
- `GET /api/lands`

### Stores (2)

Instance state under git-ignored `data/`; never hand-edit (see `AGENTS.local.md`, section 5).

- `data/lands.sqlite`
- `data/land-projects.sqlite`

### System map

No registry record of its own yet; it is described by its module's records.

### Agent brief

`python -m server.moduletree brief world/lands` prints this page and the full module docstring of every server file above.

<!-- moduletree:end -->
