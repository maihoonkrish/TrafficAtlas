# Traffic Atlas
An interactive smart traffic prediction and congestion detection project using archived Los Angeles freeway speed data. Click a detector to forecast the average speed at that location. The chart overlays subsequent archive values so a viewer can inspect forecast errors.

## Run on your laptop
Install Node.js 22 or later. Extract the ZIP, open a terminal in the folder containing package.json, and run:

    npm run build
    npm start

Open http://localhost:3000. The app uses the included pretrained weights and geographic data. No API keys, npm installation, database setup or Python installation is required for the demo. Press Ctrl+C to stop.

## Try an example
Select **I-5 · Atwater Village**, **2012-03-07**, **08:00**, **15 min**, and **Auto**. The selected observation is 28.0 mph. The model forecasts 32.8 mph for 08:15, versus 27.1 mph in the archive. Switch to the neural network or change the horizon and watch the forecast update. The other pins show speeds at the origin time.

Drag the map to pan. Click a mapped freeway or detector to select its station. Scroll to zoom around the pointer, or use the zoom buttons. With the map focused, arrow keys pan, + and − zoom, and Home fits the network. Press Play to advance the archive five minutes at a time, or drag the timeline to jump to a reading. Each frame refreshes the station speeds and requests a new forecast. Playback stops at the last available origin for the day.

## Exploring the region
The default map fits the bundled Los Angeles region. Regional view restores it, Fit network frames the eight detectors, and Locate station zooms to the selected detector. Expand map uses the entire browser viewport. Open Map layers & places to jump to a neighborhood, toggle cartographic layers or filter stations by their observed condition.

Choose mph or km/h in the header. Speed values, errors, labels, charts and CSV exports follow that choice. The serving API and model weights use mph. The archive profile summarizes the whole selected day retrospectively. Station comparisons and the network summary use readings at the replay origin. Horizon and model comparisons use the future target.

The regression suite independently computes the daily hourly statistics and checks all held-out model MAEs from the serving API. Run npm run validate after npm run build.

## Where the information comes from
- data/observations.csv contains the detector ID, local timestamp and speed in mph. There are 2,016 five-minute records per station for March 1–7, 2012.
- data/network.json maps each detector to a freeway, area and coordinates.
- data/traffic.sqlite contains indexed observations and a roads table, so you can explore both in DB Browser for SQLite. Join observations.road to roads.id. Example: SELECT time, value FROM observations WHERE road='716960' ORDER BY time;
- The historical source is Los-loop from T-GCN, derived from METR-LA. Missing speeds were interpolated before publication, without per-row flags. Treat published speeds as archive values. Interpolation may use information from later observations.
- Map lines express freeway geography. Each forecast applies at the sensor pin, with no claim about every point along a freeway.

## Training and inference
ml/train.py reads the CSV, makes six-lag input windows, encodes hour and weekday with sine and cosine, and one-hot encodes the detector. Four direct output targets are the speeds 5, 10, 15 and 20 minutes after the origin. The earliest 70% of unique timestamps supply training data, the next 15% validation and the last 15% test data. An origin's entire target window must fall within the split. Past observations remain available as they would at forecast time. Standardization and road reference speeds are fit only on training observations.

Ridge regression learns a regularized linear relationship. The neural network has two ReLU hidden layers with 48 and 24 units and is trained with Adam; its checkpoint is chosen by chronological validation MAE. Persistence repeats the latest speed for every horizon. Auto chooses between the two trained models per horizon by validation MAE. Model lab reports held-out MAE and RMSE for all three.

On the test set, five-minute MAE is 2.29 mph for ridge, 2.33 for the neural network and 2.35 for persistence. At 20 minutes persistence performs best at 3.14 mph. The short archive gives limited evidence about other weeks, cities or seasonal traffic.

worker/api.js uses exported weights and scalers to run inference for each request. Target observations are looked up separately after prediction. The offline SQLite file and the read-only data bundled into the server are generated together. The browser never trains the models or fabricates readings.

Congestion is a speed-based rule applied to each model forecast. Below half the station's training-period 75th-percentile speed is Heavy, below three quarters is Slowing, and higher speeds are Flowing. The dataset does not supply verified congestion classes.

## Reproduce training
With Python 3.12 installed, run these commands from the project root:

    python -m pip install -r ml/requirements.txt
    python ml/train.py
    npm run build
    npm run validate
    npm start

Training rewrites the weights, scaler parameters, held-out scores, replay archive and SQLite database. Restart a running server after rebuilding. The checks cover all stations, horizons and models, invalid selections, recorded target lookups and prediction parity between the training and serving implementations.

## Tests

Run `npm test` for JavaScript unit tests, a local HTTP server smoke test and the full archive regression suite. With Python 3.12 and the packages in ml/requirements.txt installed, run `npm run test:all` to include isolated retraining and invalid-input tests. These tests write temporary outputs and leave the bundled models untouched.

The congestion outlook shows the rule-based traffic class at each lead. Turn on **Show station reference speed** to compare the chart with the station’s training-period 75th percentile. Expand **View chart readings** for exact archived and predicted values and signed error. A negative signed error means the model underestimated speed.

## Request flow
1. ui/app.js requests GET /api/network and /api/geography to draw the map. GET /api/times?road=716960 lists valid test origins.
2. GET /api/forecast?road=716960&time=2012-03-07T08:00&h=3&model=auto selects the 15-minute target. h is the number of five-minute steps. Model options are auto, ridge, neural and persistence.
3. The server returns the forecast, archived target, congestion estimate, historical series and map observations. The UI displays those values and plots the comparison.
