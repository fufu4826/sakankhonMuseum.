# ระบบจัดการห้อง - รายละเอียดทางเทคนิค

## สถาปัตยกรรมระบบ

```
┌─────────────────────────────────────────────────────┐
│         hotspot-admin.html (Frontend)               │
│  ┌─────────────────────────────────────────────┐   │
│  │ Room Management UI & Controls               │   │
│  │  - Add Room Button                          │   │
│  │  - Edit Room Button                         │   │
│  │  - Delete Room Button                       │   │
│  │  - Room Modal Dialog                        │   │
│  └─────────────────────────────────────────────┘   │
│  ┌─────────────────────────────────────────────┐   │
│  │ JavaScript Functions                        │   │
│  │  - loadRooms()                              │   │
│  │  - updateSceneSelect()                      │   │
│  │  - saveRoom()                               │   │
│  │  - deleteRoom()                             │   │
│  └─────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────┬──┘
                                                     │
                          HTTP API Calls
                                                     │
┌──────────────────────────────────────────────────┴──┐
│      server.js (Backend - Express.js)              │
│  ┌─────────────────────────────────────────────┐   │
│  │ Room API Endpoints                          │   │
│  │  GET    /api/rooms       - ดึงรายชื่อห้อง    │   │
│  │  POST   /api/rooms       - สร้างห้องใหม่     │   │
│  │  PUT    /api/rooms/:id   - อัปเดตห้อง      │   │
│  │  DELETE /api/rooms/:id   - ลบห้อง          │   │
│  └─────────────────────────────────────────────┘   │
│  ┌─────────────────────────────────────────────┐   │
│  │ File Operations                             │   │
│  │  - safeWriteJSON()                          │   │
│  │  - JSON.parse/stringify                     │   │
│  └─────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────┬──┘
                                                     │
                          File System
                                                     │
┌──────────────────────────────────────────────────┴──┐
│      code-json/rooms.json (Data Storage)           │
│                                                     │
│  [                                                  │
│    { "id": 0, "name": "ห้องที่ 1", "file": "..." }, │
│    { "id": 1, "name": "ห้องที่ 2", "file": "..." }, │
│    ...                                              │
│  ]                                                  │
└─────────────────────────────────────────────────────┘
```

## Data Flow

### การเพิ่มห้องใหม่
```
1. User clicks "เพิ่มห้องใหม่"
   ↓
2. showRoomModal() opens form
   ↓
3. User enters name and file, clicks "บันทึก"
   ↓
4. saveRoom() → POST /api/rooms
   ↓
5. server.js:
   - Reads rooms.json
   - Finds max ID
   - Adds new room with ID = max + 1
   - Writes rooms.json
   ↓
6. Response sent back to client
   ↓
7. loadRooms() refreshes room list
   ↓
8. updateSceneSelect() updates dropdowns
   ↓
9. New room appears in "เลือกห้อง" dropdown
```

### การเลือกและแก้ไขห้อง
```
1. User selects room from dropdown (sceneSelect)
   ↓
2. change event handler:
   - Gets roomId from sceneSelect.value
   - Finds sceneIndex = SCENES.findIndex(s => s.id === roomId)
   - Calls loadScene(sceneIndex)
   ↓
3. loadScene(sceneIndex):
   - Sets currentSceneIndex = sceneIndex
   - Loads image from SCENES[sceneIndex].file
   - Updates UI with room name and file
   ↓
4. User clicks "แก้ไขชื่อห้อง"
   ↓
5. showRoomModal(room) populates form with current values
   ↓
6. User modifies and clicks "บันทึก"
   ↓
7. saveRoom() → PUT /api/rooms/:id
   ↓
8. server.js updates rooms.json
   ↓
9. loadRooms() refreshes and updates UI
```

### การลบห้อง
```
1. User clicks "ลบห้อง"
   ↓
2. deleteRoom() shows confirmation dialog
   ↓
3. If confirmed: DELETE /api/rooms/:id
   ↓
4. server.js:
   - Finds room by ID
   - Removes from array
   - Writes rooms.json
   ↓
5. loadRooms() refreshes list
   ↓
6. Room removed from dropdown
```

## Database Structure

### rooms.json
```json
[
  {
    "id": 0,                    // Unique identifier (auto-generated)
    "name": "ห้องที่ 1",        // Display name
    "file": "room1.jpg"         // Image file path
  },
  {
    "id": 1,
    "name": "ห้องใหม่",
    "file": "img/custom.jpg"    // Can use img/ or room/ folder
  }
]
```

### hotspots.json (unchanged structure)
```json
{
  "0": [                        // Key is room ID as string
    {
      "id": "hs-0-1",
      "label": "Hotspot 1",
      "yaw": 0.91,
      "pitch": 0,
      "targetScene": null,      // Can be null or room ID for portal
      "title": "...",
      "text": "...",
      "media": [],
      "audio": "..."
    }
  ],
  "1": [...],
  "2": [...]
}
```

## Key Implementation Details

### Room ID Management
- Room IDs are sequential integers starting from 0
- When creating a new room: `newId = Math.max(...room.ids) + 1`
- Room ID is used as the key in hotspots.json for storing hotspots

### Scene Mapping
- SCENES array = ROOMS array (both contain room objects)
- sceneIndex = position in SCENES array (0, 1, 2, ...)
- room.id = unique identifier (can be different order)
- currentSceneIndex = currently displayed scene index in SCENES array

### Portal System (targetScene)
- Hotspot.targetScene stores the room.id (number)
- When clicking portal hotspot: player navigates to that room ID
- The room.id is used to look up SCENES array for the actual room data

## API Endpoints

### GET /api/rooms
**Response:**
```json
[
  { "id": 0, "name": "ห้องที่ 1", "file": "room1.jpg" },
  { "id": 1, "name": "ห้องที่ 2", "file": "room2.jpg" }
]
```

### POST /api/rooms
**Request:**
```json
{
  "name": "ห้องใหม่",
  "file": "room3.jpg"
}
```
**Response:**
```json
{
  "ok": true,
  "room": {
    "id": 2,
    "name": "ห้องใหม่",
    "file": "room3.jpg"
  }
}
```

### PUT /api/rooms/:id
**Request:**
```json
{
  "name": "ห้องแก้ไข",
  "file": "room_new.jpg"
}
```
**Response:** Same as POST

### DELETE /api/rooms/:id
**Response:**
```json
{
  "ok": true,
  "message": "ลบห้องสำเร็จ"
}
```

## Error Handling

### Frontend
- Alert dialogs for validation errors
- Try-catch blocks for API calls
- Status text updates for user feedback
- Modal auto-closes on successful save

### Backend
- 404 errors for missing rooms
- 500 errors for file write failures
- Atomic writes using temp files (safeWriteJSON)
- JSON validation on read

## File Structure
```
ilac/
├── hotspot-admin.html          (Updated with room management UI)
├── code-js/
│   └── server.js               (Updated with room endpoints)
├── code-json/
│   ├── rooms.json              (NEW - Room configuration)
│   ├── settings.json           (Existing)
│   └── hotspots.json           (Existing)
└── ROOM_MANAGEMENT_GUIDE.md    (This guide)
```

## Security Considerations

1. **File Paths**: Room file paths should only reference valid directories
   - Allowed: "room1.jpg", "img/photo.jpg", "audio/sound.mp3"
   - Not checked in current implementation (trust admin input)

2. **ID Validation**: Room IDs are validated to be numbers
   - Database lookup ensures only valid IDs are processed

3. **Atomic Writes**: Using temp files prevents partial writes
   - Prevents data corruption on server crash

4. **No Deletion Cascade**: Deleting room doesn't delete hotspots
   - Orphaned hotspots remain but won't be displayed
   - Can be recovered if room is recreated with same ID
