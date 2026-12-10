# Offline checks of the saved forecast artefacts; not a new model fit or tuning step.
options(stringsAsFactors=FALSE)
root <- 'analysis/outputs/pilot'
read <- function(n)read.csv(file.path(root,paste0(n,'.csv')),fileEncoding='UTF-8')
p <- read('forecast_predictions');m <- read('forecast_metrics');d <- read('forecast_design');a <- read('forecast_eligibility')
for(x in list(p,m,d,a))stopifnot(all(x$dataset_label=='Pilot — feasibility only'))
h <- read.csv('analysis/inputs/pilot/hourly.csv')
stopifnot(nrow(p)==6,identical(as.integer(p$hour_index),18:23),all(p$actual==h$listens[19:24]),
 all(p$persistence==h$listens[18:23]),all(a$exclusion[1:3]=='Not enough previous hours.'),d$training_rows==15,d$training_excluded==3,
 d$test_rows==6,d$test_excluded==0,all(a$coverage_known),sum(a$eligible & a$period=='training')==15)
for(method in c('persistence','ridge','shallow_tree')) {
  err <- p[[method]]-p$actual;row <- m[m$method==method,]
  stopifnot(nrow(row)==1,row$eligible_test_hours==6,all(p[[method]]>=0),
    abs(row$MAE_listens-mean(abs(err)))<1e-10,abs(row$RMSE_listens-sqrt(mean(err^2)))<1e-10)
}
stopifnot(file.info(file.path(root,'forecast_actual_predicted.png'))$size>0)
cat('Forecast output checks passed: actuals, lagged baseline, 15/6 rows, exclusions and independently recomputed MAE/RMSE.\n')
