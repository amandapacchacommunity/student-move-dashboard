# Student Housing Mobility Dashboard (2025)

<a href="https://amandapacchacommunity.github.io/resume2026/portfolio.html"><img src="assets/amanda-paccha-mark.svg" alt="Amanda Paccha logo" width="24" height="24" align="absmiddle"></a> by [Amanda Paccha](https://amandapacchacommunity.github.io/resume2026/portfolio.html). See more of my work in the [portfolio](https://amandapacchacommunity.github.io/resume2026/portfolio.html).

## Overview
This project is a synthetic dashboard showing neighborhood popularity and student movement patterns for students moving off campus in Chicago.

It demonstrates how mobility and housing data can support student services, institutional planning, and community engagement.

## What This Demonstrates
- Student mobility analysis
- Housing trend visualization
- Neighborhood-level insight
- Student support decision-making
- Planning support for urban academic environments

## Key Features
- Synthetic student housing dataset
- Neighborhood popularity indicators
- Mobility trend views
- Interactive dashboard presentation
- Planning-oriented summary metrics

## Example Use Cases
This type of model could support:
- Student affairs planning
- Off-campus housing support
- Urban campus strategy
- Community partnership development
- Institutional research

## Data Note
All data is synthetic and created for demonstration purposes only.

- `data/student_points.json` has one point per simulated student move, used for the heat map.
- `data/student_moves.json` has yearly counts and details for each of the 23 neighborhoods. Its counts equal the number of points, so the map, cards and popups always agree.
- Both files come from `tools/generate_data.py`. Points cluster near real campuses and CTA stations, but the counts are invented. Edit the `NEIGHBORHOODS` list and run `python3 tools/generate_data.py` to regenerate.

## About This Work
This project is part of a broader portfolio focused on institutional insight, student support systems, and decision analytics.

## Author
Amanda Paccha  
Institutional Strategy, Governance & Decision Support  
GitHub: https://github.com/amandapacchacommunity
