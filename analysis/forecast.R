# Pilot cohort one-step-ahead retrospective forecast. Settings fixed before test evaluation.
options(stringsAsFactors=FALSE)
SETTINGS <- list(lags=1:3, train_end=17L, test_hours=18:23, lambda=10,
                 tree_maxdepth=2L, tree_minsplit=6L, tree_minbucket=3L, tree_cp=.01)
features <- function(y, known) {
  stopifnot(length(y)==24, length(known)==24, all(!known | (!is.na(y)&y>=0&y==floor(y))))
  y[!known] <- NA_real_
  x <- sapply(SETTINGS$lags,function(lag)c(rep(NA_real_,lag),head(y,-lag)))
  colnames(x) <- paste0('lag',SETTINGS$lags)
  list(y=y,x=x)
}
forecast <- function(y,known) {
  f <- features(y,known);x <- f$x;y <- f$y
  complete <- complete.cases(cbind(y,x))
  train <- which((0:23)<=SETTINGS$train_end & complete)
  test <- which((0:23)%in%SETTINGS$test_hours & complete)
  if(length(train)<6||!length(test))stop('Insufficient common eligible rows; unknown coverage is not zero')
  # Training statistics and fits are frozen for all six sequential test targets.
  center <- colMeans(x[train,,drop=FALSE]);scale <- apply(x[train,,drop=FALSE],2,sd)
  scale[scale==0] <- 1
  z <- sweep(sweep(x,2,center,'-'),2,scale,'/')
  intercept <- mean(y[train]);zt <- z[train,,drop=FALSE]
  beta <- solve(crossprod(zt)+diag(SETTINGS$lambda,ncol(zt)),crossprod(zt,y[train]-intercept))
  data <- data.frame(target=y,x)
  tree <- rpart::rpart(target~lag1+lag2+lag3,data=data[train,],method='anova',
    control=rpart::rpart.control(maxdepth=SETTINGS$tree_maxdepth,minsplit=SETTINGS$tree_minsplit,
      minbucket=SETTINGS$tree_minbucket,cp=SETTINGS$tree_cp,xval=0,maxsurrogate=0,usesurrogate=0))
  predictions <- data.frame(hour_index=test-1L,actual=y[test],
    persistence=x[test,'lag1'],ridge=pmax(0,as.numeric(intercept+z[test,,drop=FALSE]%*%beta)),
    shallow_tree=pmax(0,as.numeric(predict(tree,newdata=data[test,c('lag1','lag2','lag3'),drop=FALSE]))))
  metrics <- do.call(rbind,lapply(c('persistence','ridge','shallow_tree'),function(method){
    err <- predictions[[method]]-predictions$actual
    data.frame(method=method,eligible_test_hours=nrow(predictions),MAE_listens=mean(abs(err)),RMSE_listens=sqrt(mean(err^2)))
  }))
  audit <- data.frame(hour_index=0:23,period=ifelse(0:23<=17,'training','test'),
    coverage_known=known,eligible=complete,
    exclusion=ifelse(!known,'unknown target coverage',ifelse(0:23<max(SETTINGS$lags),'Not enough previous hours.',
      ifelse(!complete,'lag unavailable or unknown coverage','none'))))
  list(predictions=predictions,metrics=metrics,audit=audit,train=train,test=test,beta=beta,center=center,scale=scale,tree=tree)
}
check_forecast <- function() {
  # SYNTHETIC tests; no genuine listen histories or database access.
  y <- c(12,9,14,3,7,8,20,4,6,5,18,2,16,11,7,4,9,8,3,6,4,10,2,5)
  known <- rep(TRUE,24);base <- forecast(y,known)
  stopifnot(length(base$train)==15,length(base$test)==6,all(base$predictions$persistence==y[18:23]))
  for(t in 19:24) {
    changed <- y;changed[t:24] <- changed[t:24]+1000
    alt <- forecast(changed,known)
    cols <- c('persistence','ridge','shallow_tree');before <- base$predictions$hour_index<=t-1
    stopifnot(isTRUE(all.equal(base$predictions[before,cols],alt$predictions[before,cols])),
              isTRUE(all.equal(base$beta,alt$beta)),isTRUE(all.equal(base$tree,alt$tree)))
  }
  missing <- known;missing[20] <- FALSE
  excluded <- forecast(y,missing)
  stopifnot(!any(excluded$predictions$hour_index%in%19:22),nrow(excluded$predictions)==2)
  zero <- y;zero[20] <- 0;stopifnot(nrow(forecast(zero,known)$predictions)==6)
  constant <- forecast(rep(4,24),known)
  stopifnot(all(constant$metrics$MAE_listens==0),all(constant$metrics$RMSE_listens==0))
  stopifnot(all(base$metrics$MAE_listens>=0),all(base$metrics$RMSE_listens>=base$metrics$MAE_listens))
  cat('Forecast synthetic checks passed: frozen fits, future-count invariance, common eligible rows, unknown vs zero.\n')
}
args <- commandArgs(trailingOnly=TRUE)
if(identical(args,'--self-test')) {check_forecast();quit(status=0)}
if(length(args)!=2)stop('Usage: Rscript analysis/forecast.R INPUT_DIRECTORY OUTPUT_DIRECTORY')
input <- args[1];output <- args[2]
m <- read.csv(file.path(input,'metadata.csv'),fileEncoding='UTF-8')
stopifnot(nrow(m)==1,m$dataset_kind=='pilot',basename(input)=='pilot',basename(output)=='pilot',
          normalizePath(input)!=normalizePath(output,mustWork=FALSE))
h <- read.csv(file.path(input,'hourly.csv'));coverage <- read.csv(file.path(input,'hourly_coverage.csv'),fileEncoding='UTF-8')
stopifnot(identical(as.integer(h$hour_index),0:23),identical(as.integer(coverage$hour_index),0:23),
          !anyNA(coverage$coverage_known),all(coverage$archive_sha256==m$archive_sha256))
label <- 'Pilot — feasibility only'
stopifnot(all(coverage$dataset_label==label))
result <- forecast(h$listens,coverage$coverage_known)
dir.create(output,recursive=TRUE,showWarnings=FALSE)
write <- function(x,name)write.csv(data.frame(dataset_label=label,x),file.path(output,paste0(name,'.csv')),row.names=FALSE,na='',fileEncoding='UTF-8')
write(result$predictions,'forecast_predictions');write(result$metrics,'forecast_metrics');write(result$audit,'forecast_eligibility')
write(data.frame(training_period_hours=18,training_rows=length(result$train),training_excluded=18-length(result$train),
 test_period_hours=6,test_rows=length(result$test),test_excluded=6-length(result$test),
 lags='1,2,3',ridge_lambda=10,tree_maxdepth=2,tree_minsplit=6,tree_minbucket=3,tree_cp=.01,
 evaluation='retrospective reconciled counts; not live availability'),'forecast_design')
png(file.path(output,'forecast_actual_predicted.png'),width=1200,height=750)
matplot(result$predictions$hour_index,result$predictions[,c('actual','persistence','ridge','shallow_tree')],
 type='b',pch=16:19,lty=1:4,col=c('black','#0072B2','#D55E00','#009E73'),
 xlab='Test hour since pilot start (one step ahead; observed preceding counts)',ylab='Cohort listens',
 main=paste(label,'\nNext-hour cohort forecast — retrospective test'))
legend('topleft',c('Actual','Persistence','Ridge (lambda 10)','Shallow tree (depth <= 2)'),
 col=c('black','#0072B2','#D55E00','#009E73'),pch=16:19,lty=1:4,bty='n')
dev.off()
writeLines(c(label,'Retrospective demonstration using reconciled counts, including events recovered after original forecast time.',
 'One model fit on hours 0–17 only. Lag 1/2/3 features use earlier observed hours. No refitting on test outcomes.',
 'Ridge minimises training squared error plus 10 * sum(beta^2), with training-only standardisation and an unpenalised intercept.',
 'Tree settings fixed: anova, maxdepth 2, minsplit 6, minbucket 3, cp .01, xval 0. Predictions clipped at zero, not rounded.',
 'All methods evaluated on the same eligible test hours. Unknown coverage excluded, never imputed as zero.',
 'Six test hours cannot establish reliable live performance. No parameter selection or assessed-data claim follows.',
 paste('rpart version:',packageVersion('rpart'))),file.path(output,'forecast_notes.txt'),useBytes=TRUE)
writeLines(c(label,sub('[[:blank:]]+$','',capture.output(sessionInfo()))),
           file.path(output,'forecast_R-session.txt'),useBytes=TRUE)
print(result$metrics,row.names=FALSE)
cat('Fitted training rows:',length(result$train),'; common test rows:',length(result$test),'\n')
