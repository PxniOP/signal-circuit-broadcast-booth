# Signal Circuit

Signal Circuit is a one-minute puzzle game for a shared event booth. Rotate tiles to reconnect a broadcast from IN to OUT. Each circuit adds a constraint, from a relay that has to receive power to two linked tiles that turn together. An amber OUT means the signal has reached the output while a relay is still missing.

## Play the demo

Open [index.html](index.html) in a modern browser. Use touch or a mouse, or use the arrow keys to select a tile and press Enter or Space to rotate it. Select a circuit pack and start a timed run or enter untimed practice. After practice, choose **Start timed run** to challenge the same pack or **Practice again** to keep learning it. **Change pack** takes you back to the lobby.

The timed run uses 60 seconds of play time, with the clock paused between circuits. Finished timed runs rank by elapsed time, then by number of turns. Scores stay on the device and compare attempts at the same pack. Practice and unfinished runs leave the leaderboard alone. The game runs offline without an account or a server.

## Methodology and development tools

The booth concept uses a single action, tile rotation, and the wire shows the consequence of each action. Eight packs let two visitors play the same challenge on one station. Circuit-specific instructions and state changes show when the output is linked and which relays still need power. An untimed mode lets visitors learn, then start the same timed challenge with one tap.

Kotlin/JVM 2.5.0 builds [levels.js](levels.js) from [build-levels.kt](build-levels.kt). The generator makes deterministic scrambles for 24 boards, respects stage move ranges, and checks that every stored solution restores the board, including coupled turns. A solved orientation from the first move on each opening board is used for its highlight. The generated data is used by the browser game.

IntelliJ IDEA OSS 2026.3.2 ran two command-line inspections on the original generator. The default profile reported zero findings and the optional maintainability profile reported documentation and console-output findings. The inspections were a review step on that earlier version. Codex assisted with game code, visual design, level generation, documentation and automated checks.

## Rebuild the boards

From this directory, use Kotlin/JVM 2.5.0 and Java. Windows installations outside PATH can invoke `kotlinc.bat` by full path. The optional JSON is for playback verification. Write it outside any deployed demo directory.

```powershell
$signalBuild = Join-Path $env:TEMP 'signal-circuit-generator.jar'
$signalSolutions = Join-Path $env:TEMP 'signal-circuit-solutions.json'
kotlinc build-levels.kt -include-runtime -d $signalBuild
java -jar $signalBuild levels.js $signalSolutions
```

## Verification

Automated browser play on the previous variant completed all 24 boards from local files, including keyboard controls, simulated touch, relay checks, timing, and score persistence. A focused offline Chrome check for this revision covered the new practice-to-timed handoff, practice replay and timed retry on an emulated 320 × 568 touch display. The source and generated boards are present in this folder. Event-floor throughput and first-time-player completion are open questions for a human pilot.
