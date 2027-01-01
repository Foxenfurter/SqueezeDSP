package Plugins::SqueezeDSP::UI_Functions;
use strict;
use JSON::XS;
use MIME::Base64;
use File::Copy;
use File::Spec::Functions qw(catdir catfile);  # ADD THIS IMPORT
use File::Basename;

sub filtersQuery {
    my $request = shift;
    my $client = $request->client();
    Plugins::SqueezeDSP::Utils::debug("query: filters");

    if($request->isNotQuery([[ $Plugins::SqueezeDSP::Plugin::thistag . '.filters' ]])) {
        $request->setStatusBadDispatch();
        return;
    }
	# return "Filter_loop" with list of the available filters
	# and "Preset_loop" with list of the available presets
	# (only their short names, not full paths)
    my %filters = getFiltersListNoNone($client, $Plugins::SqueezeDSP::Plugin::pluginImpulsesDataDir, 0);
    my $cnt = 0;
    foreach my $ff(sort { uc($a) cmp uc($b) } keys %filters) {
        $request->addResultLoop('FIRWavFile_loop', $cnt, 0, $ff);
        $cnt++;
    }

    my %presets = getPresetsListNoNone($client, 0);
    $cnt = 0;
    foreach my $ff(sort { uc($a) cmp uc($b) } keys %presets) {
        $request->addResultLoop('Preset_loop', $cnt, 0, $ff);
        $cnt++;
    }

    $request->setStatusDone();
}

sub logsummaryQuery {
    my $request = shift;
    my $client = $request->client();
    my $clientID = $client->id();
    my $tracklimit = 10;
    Plugins::SqueezeDSP::Utils::debug("query: logsummary");

    if($request->isNotQuery([[ $Plugins::SqueezeDSP::Plugin::thistag . '.logsummary' ]])) {
        $request->setStatusBadDispatch();
        return;
    }
    
    my $startline = '';
    my $trackcount = 0;
    my @reportlines;
    my @startvalues;

    Plugins::SqueezeDSP::Utils::debug("Opening log file " . $Plugins::SqueezeDSP::Plugin::logfile . " for " . $clientID);
    if (! -e $Plugins::SqueezeDSP::Plugin::logfile) {
        Plugins::SqueezeDSP::Utils::debugOnce('logfile', "Log file does not exist: $Plugins::SqueezeDSP::Plugin::logfile");
        $request->addResult("trackcount", 0);
        $request->setStatusDone();
        return;
    }

    Plugins::SqueezeDSP::Utils::debugOnce('logfile');

    open(FILE, "<$Plugins::SqueezeDSP::Plugin::logfile") or die("Could not open log file. $!\n");
    # The open page asks every 15 seconds and LMS waits while this runs, so read only the end of a long log
    my $tail = 1024 * 1024;
    if (-s FILE > $tail) {
        seek(FILE, -$tail, 2);
        <FILE>;    # the rest of a line cut in two
    }
    while(<FILE>) {
        my($line) = $_;
        chomp($line);
        if (index($line, '=>') != -1 && index($line, $clientID) != -1) {
            $startline = $line;
        }
        if (index($line, 'peak') != -1 && index($line, $clientID) != -1) {
            my @endvalues = split(' ', $line);
            if ($endvalues[3] != 0) {
                @startvalues = split(' ', $startline);
                my %reportrow = (
                    date    => $startvalues[0],
                    time    => $startvalues[1],
                    playerid => $startvalues[2],
                    inputrate => $startvalues[3],
                    outputrate    => $startvalues[6],
                    preamp     => $startvalues[10],    
                    internalgain => $startvalues[14],   # <-- 2026/03/27
    				peakdBfs     => $endvalues[13],
    				inputpeak    => $endvalues[17],     # <-- 2026/03/27
                );
                push @reportlines, \%reportrow;
                $trackcount++;
            }
        } 
    }
    close(FILE);
    
    if($trackcount > $tracklimit) {
        $trackcount = $tracklimit;
    }
    my $length = scalar @reportlines;
    my $firstline = $length - $trackcount;
    my $lastline = $length - 1;
    my $trackpos = 1;
    for (my $i = $firstline; $i <= $lastline; $i++) {
        my $reportrow = $reportlines[$i];
        $request->addResult("date_$trackpos", $reportrow->{date});
        $request->addResult("time_$trackpos", $reportrow->{time});
        $request->addResult("playerid_$trackpos", $reportrow->{playerid});
        $request->addResult("inputrate_$trackpos", $reportrow->{inputrate});
        $request->addResult("outputrate_$trackpos", $reportrow->{outputrate});
        $request->addResult("preamp_$trackpos", $reportrow->{preamp});
        $request->addResult("internalgain_$trackpos", $reportrow->{internalgain});  # <-- 2026/03/27
		$request->addResult("peakdBfs_$trackpos",     $reportrow->{peakdBfs});
		$request->addResult("inputpeak_$trackpos",    $reportrow->{inputpeak}); # <-- 2026/03/27
        $trackpos++;
    }

    $request->addResult("trackcount", $trackcount);
    $request->setStatusDone();
}

sub importwavCommand {
    my $request = shift;
    my $client = $request->client();
    Plugins::SqueezeDSP::Utils::debug("importwavCommand ENTERED");

    if($request->isNotQuery([[ $Plugins::SqueezeDSP::Plugin::thistag . '.importwav' ]])) {
        $request->setStatusBadDispatch();
        return;
    }

    my $filename = $request->getParam('_p0') || 'audio.wav';
    my $base64   = $request->getParam('_p1');
    Plugins::SqueezeDSP::Utils::debug("Raw filename: " . $filename);

    unless ($base64) {
        $request->setStatusBadParams("Missing audio data");
        return;
    }

    # Security-focused sanitization
    # 1. Remove path components
    $filename =~ s/.*[\\\/]//g;
    
    # 2. Remove unsafe characters (keep alphanumeric, dots, dashes, underscores)
    $filename =~ s/[^\w\.\-]//g;
    
    # 3. Ensure we have a .wav extension
    $filename =~ s/\.wav$//i;
    $filename .= ".wav";
    
    # 4. Handle empty filename case
    $filename = "audio_import.wav" if $filename eq ".wav";
    Plugins::SqueezeDSP::Utils::debug("Sanitized filename: $filename");
    Plugins::SqueezeDSP::Utils::debug("Base64 length: " . length($base64));
    # Configure save path
    my $filepath = catfile($Plugins::SqueezeDSP::Plugin::pluginImpulsesDataDir, $filename);
 # Save file    
    if (open(my $fh, '>', $filepath)) {
        binmode $fh;
        print $fh decode_base64($base64);
        close $fh;
        Plugins::SqueezeDSP::Utils::debug("Saved WAV file: $filepath");
        $request->addResult('_success', 1);
        $request->setStatusDone();
    } else {
        Plugins::SqueezeDSP::Utils::debug("Save failed: $!");
        $request->setStatusBadParams("Couldn't write file: $!");
    }
}

# Loading a preset changes the settings file, and the page then calls saveall, which needs to know if the DSP was on
my %_wasOnBeforePreset;

# Opens the current stream again, so that new settings are heard now and not from the next track
sub restartStream {
    my $client     = shift;
    my $controller = $client->controller() or return;
    my $song       = $controller->playingSong() or return;
    my $isPaused   = $controller->isPaused();
    return unless $isPaused || $controller->isPlaying();

    # Another device controls these streams, and would be asked to seek or start again
    my $url = $song->track()->url // '';
    if( $url =~ m{^(?:(?:spoton|spotify)://connect-|airplay:)}i ) {
        Plugins::SqueezeDSP::Utils::debug("Settings apply from the next track, no restart for $url");
        return;
    }

    # LMS remembers how this song can seek, which depends on the rule
    $song->_canSeek(undef) if $song->can('_canSeek');

    my $duration = $controller->playingSongDuration();
    if( !$duration ) {
        # Live: play the station again. A seek would take some back to the start of the programme
        Plugins::SqueezeDSP::Utils::debug("Live stream " . ( $isPaused ? "stopped, play starts it again" : "started again" ));
        $client->execute( $isPaused ? ['stop'] : [ 'playlist', 'jump', Slim::Player::Source::playingSongIndex($client) ] );
        return;
    }

    my $position = $controller->playingSongElapsed();
    unless( defined $position && $song->canSeek() ) {
        Plugins::SqueezeDSP::Utils::debug("Settings apply from the next track, this one cannot seek");
        return;
    }

    # Whole seconds, as not every source takes fractions. While paused, LMS only notes where to resume
    $position = int( $isPaused ? $position : $position + 1 );
    return if $position >= $duration;
    $client->execute( [ 'time', $position ] );
    Plugins::SqueezeDSP::Utils::debug("Stream opened again at $position");
}

sub saveallCommand {
    my $request = shift;
    my $client = $request->client();
    Plugins::SqueezeDSP::Utils::debug("Saving settings");
    
    if($request->isNotQuery([[ $Plugins::SqueezeDSP::Plugin::thistag . '.saveall' ]])) {
        Plugins::SqueezeDSP::Utils::oops($client, undef, "saveall not command");
        $request->setStatusBadDispatch();
        return;
    }

    my $json = $request->getParam('val') or return $request->setStatusBadParams("No data");
    my $data = eval { decode_json($json) };
    if ($@) {
        Plugins::SqueezeDSP::Utils::debug("JSON decode failed: $@");
        return $request->setStatusBadParams("Invalid JSON");
    }
    
    my $myJSONFile = Plugins::SqueezeDSP::Utils::getPrefFile($client);
    Plugins::SqueezeDSP::Utils::debug("Saving settings to: $myJSONFile");
    Plugins::SqueezeDSP::Utils::debug("JSON length: " . length($json));
    # A page opened before an update sends no Environment, so keep the player's own
    if ($client && ref $data eq 'HASH' && !$data->{Environment}) {
        my $environment = Plugins::SqueezeDSP::Utils::getEnvironment($client);
        $data->{Environment} = $environment if $environment;
    }
    my $wasOn = $client && ( delete $_wasOnBeforePreset{ $client->id } || Plugins::SqueezeDSP::Configuration::isOn($client) );
    Plugins::SqueezeDSP::Utils::SaveJSONFile($data, $myJSONFile);

    # The DSP may have been switched, so update the rules before the seek below opens the stream again
    if ($client) {
        Plugins::SqueezeDSP::Configuration::initConfiguration($client);
        Plugins::SqueezeDSP::Configuration::warnMixedSync($client);
    }

    # The engine reads its settings as it starts, so open the stream again. Not needed if the DSP was and stays off
    restartStream($client) if $client && ( $wasOn || Plugins::SqueezeDSP::Configuration::isOn($client) );

    # NOW set the request as done - this sends the response to the client
    $request->addResult('_done', 1);
    $request->setStatusDone();
}
# Set a value for a specific key - contains some deprecated code
sub setvalCommand {
    my $request = shift;
    my $client = $request->client();
    Plugins::SqueezeDSP::Utils::debug("command: setval");

    if($request->isNotQuery([[ $Plugins::SqueezeDSP::Plugin::thistag . '.setval' ]])) {
        Plugins::SqueezeDSP::Utils::oops($client, undef, "setval not command");
        $request->setStatusBadDispatch();
        return;
    }

    my $key = $request->getParam('key');
    if(!$key) {
        Plugins::SqueezeDSP::Utils::oops($client, undef, "setval, no key!");
        $request->setStatusBadDispatch();
        return;
    }

    my $val = $request->getParam('val');
    Plugins::SqueezeDSP::Utils::debug("command: setval($key,$val)");
    # Check this command is OK - not validating for now as it will fail anyway and too much change
    my $bandcount = Plugins::SqueezeDSP::Utils::getPref($client, 'EQBands');
    if($key eq 'EQBands') {
        Plugins::SqueezeDSP::Utils::setBandCount($client, $val);
        my $line = $client->string('PLUGIN_SQUEEZEDSP_CHOSEN_BANDS');
        $client->showBriefly({ 'line' => [ undef, $line ], 'jive' => { 'type' => 'popupinfo', text => [ $line ] }, }, { 'duration' => 2 });
    } elsif($key eq 'FIRWavFile' || $key eq 'MatrixFile') {
        setFilterValue($client, $key, $val);
    } elsif($key eq 'Preset') {
        loadPresetFile($client, $val);
    } else {
        Plugins::SqueezeDSP::Utils::setPref($client, $key, $val);
        my $line = $client->string('PLUGIN_SQUEEZEDSP_CHOSEN_VALUE');
        $client->showBriefly({ 'line' => [ undef, $line ], 'jive' => { 'type' => 'popupinfo', text => [ $line ] }, }, { 'duration' => 1 });
    }
    $request->setStatusDone();
}

sub setFilterValue {
    my ($client, $prf, $val) = @_;
    my $path;
    if($val eq '-' || $val eq '') {
        Plugins::SqueezeDSP::Utils::setPref($client, $prf, $val);
        my $msg = ($prf eq 'matrixfile') ? 'PLUGIN_SQUEEZEDSP_CHOSEN_MATRIXFILTERNONE' : 'PLUGIN_SQUEEZEDSP_CHOSEN_RCFILTERNONE';
        my $line = $client->string($msg);
        $client->showBriefly({ 'line' => [ undef, $line ], 'jive' => { 'type' => 'popupinfo', text => [ $line ] }, }, { 'duration' => 2 });
        return;
    }
    if($prf eq 'MatrixFile') {
        $path = catdir($Plugins::SqueezeDSP::Plugin::pluginMatrixDataDir, $val);
    } else {
        $path = catdir($Plugins::SqueezeDSP::Plugin::pluginImpulsesDataDir, $val);
    }
    if(-f $path) {
        Plugins::SqueezeDSP::Utils::setPref($client, $prf, $path);
        my $msg = ($prf eq 'matrixfile') ? 'PLUGIN_SQUEEZEDSP_CHOSEN_MATRIXFILTER' : 'PLUGIN_SQUEEZEDSP_CHOSEN_RCFILTER';
        my $line = $client->string($msg);
        $client->showBriefly({ 'line' => [ undef, $line ], 'jive' => { 'type' => 'popupinfo', text => [ $line ] }, }, { 'duration' => 2 });
    } else {
        Plugins::SqueezeDSP::Utils::debug("Can't set, file $path does not exist");
    }
}

sub saveasCommand {
    my $request = shift;
    my $client = $request->client();
    Plugins::SqueezeDSP::Utils::debug("command: saveas");

    if($request->isNotQuery([[ $Plugins::SqueezeDSP::Plugin::thistag . '.saveas' ]])) {
        Plugins::SqueezeDSP::Utils::oops($client, undef, "saveas not command");
        $request->setStatusBadDispatch();
        return;
    }

    my $key = $request->getParam('preset');
    if(!$key) {
        Plugins::SqueezeDSP::Utils::oops($client, undef, "saveas, no preset name!");
        $request->setStatusBadDispatch();
        return;
    }

    Plugins::SqueezeDSP::Utils::debug("command: saveas($key)");


    my $file = catdir($Plugins::SqueezeDSP::Plugin::pluginSettingsDataDir, join('_', split(/:/, $key)) . '.preset.json');
    Plugins::SqueezeDSP::Utils::setPref($client, 'Preset', $file);
    
    Plugins::SqueezeDSP::Utils::savePreset($client, $file);
        Plugins::SqueezeDSP::Utils::setPref($client, 'Last_preset', $key);
    my $line = $client->string('PLUGIN_SQUEEZEDSP_PRESET_SAVED');
    $client->showBriefly({ 'line' => [ undef, $line ], 'jive' => { 'type' => 'popupinfo', text => [ $line ] }, }, { 'duration' => 2 });
    $request->setStatusDone();
}

sub readClientSettings {
    my $request = shift;
    my $client = $request->client();
    Plugins::SqueezeDSP::Utils::debug("query: readClientSettings");
    my $myJSONFile = Plugins::SqueezeDSP::Utils::getPrefFile($client);
    Plugins::SqueezeDSP::Utils::debug("Reading preset file: $myJSONFile");
    $request->addResult('debug_log', Plugins::SqueezeDSP::Binary::debugOn());
    $request->addResult('output', Plugins::SqueezeDSP::Output::capabilities($client));

    if (open(my $fh, '<', $myJSONFile)) {
        Plugins::SqueezeDSP::Utils::debugOnce("settings:$myJSONFile");
        local $/;
        my $jsonContent = <$fh>;
        close $fh;
        $request->addResult('json', $jsonContent);
        $request->addResult('clientName', $client->name);
        $request->addResult('revision', $Plugins::SqueezeDSP::Plugin::revision);
        $request->setStatusDone();
    } else {
		# probably a new player
        Plugins::SqueezeDSP::Utils::debugOnce("settings:$myJSONFile", "No settings file found for $myJSONFile - returning empty defaults");
        $request->addResult('json', '{}');
        $request->addResult('clientName', $client->name);
       	$request->addResult('revision', $Plugins::SqueezeDSP::Plugin::revision);
    	$request->addResult('fresh_player', 1);  # add this
        $request->setStatusDone();
    }
}


=pod
Amended to update client information to match current client
=cut
sub readPresetSettings {
    my $request = shift;
    my $client = $request->client();
    my $presetFileName = $request->getParam('presetFileName');
    Plugins::SqueezeDSP::Utils::debug("query: readPresetSettings");
    my $myJSONFile = Plugins::SqueezeDSP::Utils::getPrefFile($client);
    Plugins::SqueezeDSP::Utils::debug("Copying preset: $presetFileName to $myJSONFile");
    
    $_wasOnBeforePreset{ $client->id } = 1 if Plugins::SqueezeDSP::Configuration::isOn($client);
    my $environment = Plugins::SqueezeDSP::Utils::getEnvironment($client);
    unless (copy($presetFileName, $myJSONFile)) {
        my $error = "Copy failed: $presetFileName → $myJSONFile: $!";
        Plugins::SqueezeDSP::Utils::debug("ERROR: $error");
        $request->setStatusBadParams($error);
        return;
    }
    
    my $settings = {};
    if (open(my $fh, '<', $myJSONFile)) {
        local $/;
        my $jsonContent = <$fh>;
        close $fh;
        $settings = decode_json($jsonContent);
        # Extract just the preset name from the full path
        my $presetName = fileparse($presetFileName, qr/\.preset\.json$/);
        


        # Update client information to match current client
        $settings->{ClientName} = $client->name;
        $settings->{Client}->{Name} = $client->name;
        $settings->{Client}->{ID} = $client->id;
        $settings->{PresetName} = $presetName;
        # The output is this player's own, whichever player the preset was saved on
        delete $settings->{Environment};
        $settings->{Environment} = $environment if $environment;
        # Write the updated settings back to the file
        if (open(my $fh_out, '>', $myJSONFile)) {
            my $updatedJsonContent = encode_json($settings);
            print $fh_out $updatedJsonContent;
            close $fh_out;

            # A preset can switch the DSP
            Plugins::SqueezeDSP::Configuration::initConfiguration($client);

            $request->addResult('json', $updatedJsonContent);
            $request->addResult('clientName', $client->name);
            $request->addResult('revision', $Plugins::SqueezeDSP::Plugin::revision);
            $request->setStatusDone();
        } else {
            my $error = "Couldn't write updated settings to $myJSONFile: $!";
            Plugins::SqueezeDSP::Utils::debug("ERROR: $error");
            $request->setStatusBadParams($error);
        }
    } else {
        my $error = "Couldn't read $myJSONFile after copy: $!";
        Plugins::SqueezeDSP::Utils::debug("ERROR: $error");
        $request->setStatusBadParams($error);
    }
    return $settings;
}

sub getFiltersListNoNone {
    my ($client, $folder, $nopath) = @_;
    my %impulses = ();
    my $types = qr/\.(?:(wav))$/i;
    opendir(DIR, $folder) or do { return %impulses; };
    for my $item (readdir(DIR)) {
        my $itemPath = $item;
        my $fullPath = catdir($folder, $item);
        if(-f $fullPath) {
            if($item =~ $types) {
                $item =~ s/\.(?:(wav))$//i;
                $impulses{$nopath ? $itemPath : $fullPath} = $item;
            }
        }
    }
    closedir(DIR);
    return %impulses;
}

sub getFiltersList {
    my ($client, $folder, $nopath) = @_;
    my %impulses = ( '-' => $client->string('PLUGIN_SQUEEZEDSP_FILTERNONE') );
    my %more = getFiltersListNoNone($client, $folder, $nopath);
    @impulses{keys %more} = values %more;
    return %impulses;
}

sub getPresetsListNoNone {
    my ($client, $nopath) = @_;
    my %presets = ();
    my $types = qr/\.(?:(preset\.json))$/i;
    if(opendir(DIR, $Plugins::SqueezeDSP::Plugin::pluginSettingsDataDir)) {
        for my $item (readdir(DIR)) {
            my $itemPath = $item;
            my $fullPath = catdir($Plugins::SqueezeDSP::Plugin::pluginSettingsDataDir, $item);
            if(-f $fullPath) {
                if($item =~ $types) {
                    $item =~ s/\.(?:(preset\.json))$//i;
                    $presets{$nopath ? $itemPath : $fullPath} = $item;
                }
            }
        }
        closedir(DIR);
    }
    return %presets;
}

sub getPresetsList {
    my ($client, $nopath) = @_;
    my %presets = ( '-' => $client->string('PLUGIN_SQUEEZEDSP_SAVEPRESETAS') );
    my %more = getPresetsListNoNone($client, $nopath);
    @presets{keys %more} = values %more;
    return %presets;
}

sub loadPresetFile {
    my ($client, $val) = @_;
    my $path = catdir($Plugins::SqueezeDSP::Plugin::pluginSettingsDataDir, $val);
    if(-f $path) {
        Plugins::SqueezeDSP::Utils::loadPrefs($client, $path, undef);
    } else {
        Plugins::SqueezeDSP::Utils::debug("Can't set, file $path does not exist");
    }
}

sub deletepresetCommand {
    my $request = shift;
    my $client  = $request->client();
    Plugins::SqueezeDSP::Utils::debug("command: deletepreset");

    if ( $request->isNotQuery(
            [[ $Plugins::SqueezeDSP::Plugin::thistag . '.deletepreset' ]] ) )
    {
        Plugins::SqueezeDSP::Utils::oops( $client, undef,
            "deletepreset not command" );
        $request->setStatusBadDispatch();
        return;
    }

    my $key = $request->getParam('preset');
    if ( !$key || $key eq '-' ) {
        Plugins::SqueezeDSP::Utils::oops( $client, undef,
            "deletepreset: no preset name" );
        $request->setStatusBadDispatch();
        return;
    }

    Plugins::SqueezeDSP::Utils::debug("command: deletepreset($key)");
	# sel_Preset values are already full paths; bare names need constructing
	my $file = ( $key =~ /\.preset\.json$/ )
		? $key
		: catdir(
			$Plugins::SqueezeDSP::Plugin::pluginSettingsDataDir,
			join( '_', split( /:/, $key ) ) . '.preset.json'
		);

    if ( !-f $file ) {
        Plugins::SqueezeDSP::Utils::oops( $client, undef,
            "deletepreset: file not found: $file" );
        $request->setStatusBadDispatch();
        return;
    }

    unless ( unlink $file ) {
        Plugins::SqueezeDSP::Utils::oops( $client, undef,
            "deletepreset: unlink failed: $!" );
        $request->setStatusBadDispatch();
        return;
    }

    # If deleted preset was the active one, clear both prefs
    my $lastPreset =
      Plugins::SqueezeDSP::Utils::getPref( $client, 'Last_preset' ) // '';
    # Last_preset is the file's path after a load, and its name after a save
    my $name = fileparse( $file, qr/\.preset\.json$/ );
    if ( $lastPreset eq $key || $lastPreset eq $name ) {
        Plugins::SqueezeDSP::Utils::setPref( $client, 'Last_preset', '' );
        Plugins::SqueezeDSP::Utils::setPref( $client, 'Preset',      '' );
    }

    my $line = $client->string('PLUGIN_SQUEEZEDSP_PRESET_DELETED');
    $client->showBriefly(
        {
            'line' => [ undef, $line ],
            'jive' => { 'type' => 'popupinfo', text => [$line] },
        },
        { 'duration' => 2 }
    );

    $request->setStatusDone();
}

# The engine's debug log, for every player: set:1 or set:0 switches it, without it this only reads it
sub debuglogCommand {
    my $request = shift;
    if ( $request->isNotQuery( [[ $Plugins::SqueezeDSP::Plugin::thistag . '.debuglog' ]] ) ) {
        $request->setStatusBadDispatch();
        return;
    }
    my $set = $request->getParam('set');
    if ( defined $set ) {
        return $request->setStatusBadParams() unless $set =~ /^[01]$/;
        Plugins::SqueezeDSP::Binary::setDebug($set);
    }
    $request->addResult( 'debug', Plugins::SqueezeDSP::Binary::debugOn() );
    $request->setStatusDone();
}

sub clearlogCommand {
    my $request = shift;
    my $client = $request->client();
    Plugins::SqueezeDSP::Utils::debug("command: clearlog");

    if($request->isNotQuery([[ $Plugins::SqueezeDSP::Plugin::thistag . '.clearlog' ]])) {
        Plugins::SqueezeDSP::Utils::oops($client, undef, "clearlog not query");
        $request->setStatusBadDispatch();
        return;
    }

    my $logfile = $Plugins::SqueezeDSP::Plugin::logfile;
    
    # Check if log file exists and is writable
    if (! -e $logfile) {
        $request->addResult('_success', 0);
        $request->addResult('_message', 'Log file does not exist');
        $request->setStatusDone();
        return;
    }
    
    if (! -w $logfile) {
        $request->addResult('_success', 0);
        $request->addResult('_message', 'Log file is not writable');
        $request->setStatusDone();
        return;
    }
    
    # Try to clear the log file
    my $success = 0;
    my $message = '';
    
    eval {
        # Open in write mode to truncate (most efficient method)
        if (open(my $fh, '>', $logfile)) {
            # Optionally add a header/timestamp
            print $fh "# Log cleared at " . scalar(localtime) . "\n";
            close $fh;
            $success = 1;
            $message = 'Log cleared successfully';
            Plugins::SqueezeDSP::Utils::debug("Log file cleared: $logfile");
        } else {
            $message = "Could not open log file for writing: $!";
        }
    };
    
    if ($@) {
        $message = "Error clearing log: $@";
        Plugins::SqueezeDSP::Utils::debug("ERROR: $message");
    }
    
    $request->addResult('_success', $success);
    $request->addResult('_message', $message);
	
    $request->setStatusDone();
}

1;
