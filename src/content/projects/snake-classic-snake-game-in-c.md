---
title: "SNAKE++ – Classic Snake Game in C++"
description: "A retro Snake game built from scratch using C++, Raylib and core data structures, featuring queue-based movement and an 8-bit graphical interface."
category: "Embedded Systems"
tags: ["C++", "Raylib", "Data Structures", "Algorithms", "FIFO Queue", "2D Grid", "Game Development", "GUI"]
order: 2
image: "../../assets/snake-plus-plus-cover.png"
imageAlt: "SNAKE++ gameplay with a green snake on a dark grid, score, best score, level and length shown above the board."
repo: "https://github.com/WishvajithWeerasinghe/snakeplusplus-main"
---

## Project Overview
SNAKE++ was developed for the Data Structures and Algorithms module at the University of Ruhuna. The project recreates the classic Snake game while demonstrating how fundamental data structures can be used in a graphical application.


<br>


## Technical Implementation
The snake body is maintained in a FIFO queue. Movement is handled by inserting the new head and removing the tail when the snake is not growing, avoiding the need to shift every segment. A two-dimensional integer grid represents empty cells, walls, food and the snake body. Direct grid indexing supports constant-time checks of individual cells for collisions and food. The game logic is separated from graphical rendering to simplify maintenance and debugging.

## User Interface and My Contribution
My main contribution was developing the interface and integrating the underlying game logic into the rendering layer. Raylib was used for the retro 8-bit visuals and particle effects. A temporary copy of the snake queue is traversed for drawing, preserving the original queue used by the game logic.

## Outcome and Team
The project connected classroom concepts with practical game development and was completed with Jayasahan Hansana and Nisuli Weerasinghe. The source code is available on GitHub.

## Source
[Project announcement](https://lnkd.in/p/gRgbcdZH)
