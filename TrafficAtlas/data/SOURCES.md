# Dataset and map provenance

The project bundles 16,128 archived speed values for eight Los Angeles County freeway monitoring stations. Each location has 2,016 consecutive five-minute values from March 1 at 00:00 to March 7 at 23:55, 2012, in Los Angeles local time. Values are vehicle speeds in miles per hour. The Los-loop CSV has station IDs in its header and one row per sampling interval. Timestamps are reconstructed from the published start date and sampling interval.

| Bundled field | Meaning |
| --- | --- |
| `time` | Timestamp in Los Angeles local time |
| `road` | Freeway detector station ID, joined directly to DCRNN coordinates |
| `value` | Archived five-minute traffic speed at that station, in mph |

The eight detectors were selected for geographic coverage on distinct highways. A road label describes the freeway near a station. Its reading represents that location. The highway shape on the map provides geographic context.

## Source data

- Speeds come from the [Los-loop files released with T-GCN](https://github.com/lehaifeng/T-GCN/blob/master/data/los_speed.csv). The [authors' description of the Los-loop experiment](https://www.mdpi.com/2220-9964/10/7/485) documents the seven-day period. Los-loop is derived from METR-LA. Its authors filled missing values by linear interpolation, and the released table has no imputation mask. Some historical values and test targets may therefore contain information from neighboring times. Report scores as performance on this benchmark, with that qualification. [LibCity dataset notes](https://bigscity-libcity-docs.readthedocs.io/en/latest/user_guide/data/raw_data.html)
- Coordinates come from the original [DCRNN station location table](https://github.com/liyaguang/DCRNN/blob/master/data/sensor_graph/graph_sensor_locations.csv). Each monitor's freeway assignment was checked against mapped highway coordinates. The station's direction of travel is unspecified.
- Freeway lines join geographic waypoints from [Travel Mapping](https://github.com/TravelMapping/HighwayData/tree/master/hwy_data/CA). Neighborhood polygons use the [Los Angeles Click That 'Hood dataset](https://github.com/codeforgermany/click_that_hood/blob/main/public/data/los-angeles.geojson).
- Minor lines represent streets on the [Los Angeles Transit Enhanced Network](https://github.com/streetsforall/hsla_data_analysis/blob/main/hsla_mobility_plan/Transit_Enhanced_Network.geojson). The LA River fill uses [Census hydrographic polygons](https://github.com/wykhuh/after-inaturalist-r/blob/main/data/cleaned/los_angeles_river.geojson). These contemporary, simplified layers orient the user on the historical playback map.

To reproduce the extract, run `python data/prepare_data.py` from the project root with an internet connection. The standard-library script pins source revisions and rebuilds the speed table, sensor metadata, and offline vector map.
