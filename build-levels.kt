import java.io.File
import kotlin.random.Random

private const val NORTH = 1
private const val EAST = 2
private const val SOUTH = 4
private const val WEST = 8

private data class Cell(val x: Int, val y: Int) {
    fun index(size: Int) = y * size + x
    fun mirror(size: Int) = Cell(x, size - 1 - y)
}

private data class Stage(
    val size: Int,
    val route: List<Cell>,
    val beacons: List<Int> = emptyList(),
    val linked: List<Int> = emptyList(),
    val moveRange: IntRange
)

private val stages = listOf(
    Stage(4, listOf(Cell(0, 1), Cell(1, 1), Cell(1, 2), Cell(2, 2), Cell(3, 2)), moveRange = 3..5),
    Stage(5, listOf(Cell(0, 1), Cell(1, 1), Cell(1, 2), Cell(2, 2), Cell(2, 3), Cell(3, 3),
        Cell(3, 2), Cell(4, 2)), beacons = listOf(4), moveRange = 6..8),
    Stage(5, listOf(Cell(0, 1), Cell(0, 2), Cell(1, 2), Cell(1, 3), Cell(2, 3), Cell(2, 2),
        Cell(2, 1), Cell(3, 1), Cell(3, 2), Cell(4, 2), Cell(4, 3)),
        beacons = listOf(3, 7), linked = listOf(2, 8), moveRange = 8..11)
)

private val shapes = listOf(NORTH or SOUTH, EAST or WEST, NORTH or EAST, EAST or SOUTH,
    SOUTH or WEST, WEST or NORTH)

private fun port(from: Cell, to: Cell) = when {
    from.x + 1 == to.x && from.y == to.y -> EAST
    from.x - 1 == to.x && from.y == to.y -> WEST
    from.y + 1 == to.y && from.x == to.x -> SOUTH
    from.y - 1 == to.y && from.x == to.x -> NORTH
    else -> error("Non-adjacent circuit cells: $from and $to")
}

private fun rotate(mask: Int, count: Int): Int {
    var result = mask
    repeat(count) { result = ((result shl 1) and 15) or (result shr 3) }
    return result
}

private fun connected(masks: List<Int>, size: Int, input: Int, output: Int, beacons: List<Int>): Boolean {
    if (masks[input] and WEST == 0) return false
    val current = ArrayDeque<Int>()
    val seen = mutableSetOf(input)
    current.add(input)
    while (current.isNotEmpty()) {
        val cell = current.removeFirst()
        val x = cell % size
        val y = cell / size
        val neighbors = listOf(
            if (y > 0) cell - size else -1, if (x + 1 < size) cell + 1 else -1,
            if (y + 1 < size) cell + size else -1, if (x > 0) cell - 1 else -1
        )
        neighbors.forEachIndexed { index, next ->
            if (next >= 0 && masks[cell] and (1 shl index) != 0 &&
                masks[next] and (1 shl ((index + 2) % 4)) != 0 && seen.add(next)) current.add(next)
        }
    }
    return output in seen && masks[output] and EAST != 0 && beacons.all { it in seen }
}

private data class Board(
    val size: Int, val input: Int, val output: Int, val beacons: List<Int>, val linked: List<Int>,
    val masks: List<Int>, val solution: List<Int>, val firstHint: Pair<Int, Int>?
) {
    fun literals(): String {
        val hint = firstHint?.let { ",firstHint:[${it.first},${it.second}]" } ?: ""
        return "{size:$size,input:$input,output:$output,beacons:$beacons,linked:$linked,masks:$masks$hint}"
    }
}

private fun createBoard(stage: Stage, seed: Int, mirror: Boolean, coachFirstMove: Boolean): Board {
    val size = stage.size
    val route = if (mirror) stage.route.map { it.mirror(size) } else stage.route
    require(route.distinct().size == route.size)
    require(route.first().x == 0 && route.last().x == size - 1)
    val indices = route.map { it.index(size) }
    val beacons = stage.beacons.map(indices::get)
    val linked = stage.linked.map(indices::get)
    val random = Random(seed)
    val solved = MutableList(size * size) { shapes.random(random) }
    route.forEachIndexed { index, cell ->
        val entry = if (index == 0) WEST else port(cell, route[index - 1])
        val exit = if (index == route.lastIndex) EAST else port(cell, route[index + 1])
        solved[indices[index]] = entry or exit
    }
    check(connected(solved, size, indices.first(), indices.last(), beacons))
    repeat(200) {
        val turns = indices.mapIndexed { index, cell ->
            if (index == 0) 0 else random.nextInt(if (rotate(solved[cell], 2) == solved[cell]) 2 else 4)
        }.toMutableList()
        if (stage.linked.isNotEmpty()) {
            val linkedTurns = random.nextInt(1, 4)
            stage.linked.forEach { turns[it] = linkedTurns }
        }

        val solution = turns.flatMapIndexed { index, count ->
            if (indices[index] in linked.drop(1)) emptyList() else List(count) { indices[index] }
        }
        if (solution.size !in stage.moveRange) return@repeat
        val masks = solved.toMutableList()
        indices.forEachIndexed { index, cell -> masks[cell] = rotate(solved[cell], (4 - turns[index]) % 4) }
        if (connected(masks, size, indices.first(), indices.last(), beacons)) return@repeat

        val replay = masks.toMutableList()
        for (cell in solution) {
            val group = if (cell in linked) linked else listOf(cell)
            group.forEach { replay[it] = rotate(replay[it], 1) }
        }
        check(replay == solved)
        val firstHint = if (coachFirstMove) solution.first().let { it to solved[it] } else null
        return Board(size, indices.first(), indices.last(), beacons, linked, masks, solution, firstHint)
    }
    error("Could not generate playable board for seed $seed")
}

fun main(args: Array<String>) {
    require(args.size in 1..2) { "Usage: java -jar build-levels.jar levels.js [solutions.json]" }
    val packs = List(8) { pack ->
        stages.mapIndexed { stageIndex, stage ->
            createBoard(stage, 113 + 37 * pack + 701 * stageIndex, pack % 2 == 1, coachFirstMove = stageIndex == 0)
        }
    }
    check(packs.map { pack -> pack.map(Board::masks) }.distinct().size == packs.size)
    File(args[0]).writeText("// Generated by build-levels.kt.\nconst CIRCUIT_PACKS = " +
        packs.joinToString(",\n", "[\n", "\n];\n") { pack ->
            pack.joinToString(",\n", "  [\n", "\n  ]") { "    ${it.literals()}" }
        })
    if (args.size == 2) {
        File(args[1]).writeText(packs.map { pack -> pack.map(Board::solution) }.toString())
    }
    println("Generated ${packs.size} packs, ${packs.sumOf(List<Board>::size)} proven-solvable boards.")
}
