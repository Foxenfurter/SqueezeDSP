package Plugins::SqueezeDSP::Configuration;
use strict;
use File::Spec::Functions qw(:ALL);
use Slim::Player::TranscodingHelper;
use Plugins::SqueezeDSP::Utils;
use Plugins::SqueezeDSP::TemplateConfig;
use Plugins::SqueezeDSP::Output;
my %_initInProgress = ();

# The state of a player whose section has no rules. Otherwise it is the names of its templates, such as FLAC_WAV_MP3
use constant STATE_OFF => 'off';

my %_ourRules;          # our commands, by profile. They are not in LMS's table, see reloadOwnRules
my $_loadedConf = '';   # stamp of the conf our rules were loaded from
my $_confWrites = 0;    # gives each rewrite its own temporary file

# ------ configuration helpers ------
sub initConfiguration {
    my $client = shift;
	#my $clientId = $client->id();
    Plugins::SqueezeDSP::Utils::debug( "client " . $client->id() ." name " . $client->name ." initializing" );

 	#return if $_initInProgress{$clientId};
    #$_initInProgress{$clientId} = 1;

	$Plugins::SqueezeDSP::Plugin::fatalError = undef;
    my $upgradeReason = '';
    my @origLines;
    my @clientIDs = sort map { $_->id() } Slim::Player::Client::clients();
    my @foundClients;
    my %writtenState;
    my $marker = qr/#\Q$Plugins::SqueezeDSP::Plugin::confBegin\E#rev:([0-9.]+)#client:([^#\s]+)#state:(\w+)#/i;

    @origLines = ();
    $Plugins::SqueezeDSP::Plugin::configPath = Plugins::SqueezeDSP::Utils::newConfigPath();
    Plugins::SqueezeDSP::Utils::debug ( "Config Path: " . $Plugins::SqueezeDSP::Plugin::configPath);

    if( -f $Plugins::SqueezeDSP::Plugin::configPath ) {
        open( CONFIG, "$Plugins::SqueezeDSP::Plugin::configPath" ) || do {
            Plugins::SqueezeDSP::Utils::fatal( $client, undef, "Can't read from $Plugins::SqueezeDSP::Plugin::configPath" );
            return 0;
        };
        @origLines = <CONFIG>;
        close( CONFIG );

        # Check for corruption: empty file or missing begin marker. Markers from before 0.2.06 have no state
        my $hasBeginMarker = grep( $_ =~ $marker, @origLines );
        if( !@origLines || !$hasBeginMarker ) {
            Plugins::SqueezeDSP::Utils::debug( "Config file missing or corrupt, will rebuild fresh" );
            $upgradeReason = "Config file missing or corrupt" unless $Plugins::SqueezeDSP::Plugin::needUpgrade;
            $Plugins::SqueezeDSP::Plugin::needUpgrade = 1;
            @foundClients = @clientIDs;   # Include all current clients
            @origLines = ();              # Discard old contents
        } else {
            my @revs = split /\./, $Plugins::SqueezeDSP::Plugin::myconfigrevision;
            for( @origLines ) {
                if( my ( $rev, $id, $state ) = $_ =~ $marker ) {
                    my @test = split /\./, $rev;
                    for my $ver ( @revs ) {
                        my $vert = shift( @test ) || 0;
                        next if $vert == $ver;
                        Plugins::SqueezeDSP::Utils::debug ("Template version higher than config: " . $ver . " - " . $vert );
                        $upgradeReason = "Previous version $rev less than my $Plugins::SqueezeDSP::Plugin::myconfigrevision ($vert less than $ver)" unless $Plugins::SqueezeDSP::Plugin::needUpgrade;
                        $Plugins::SqueezeDSP::Plugin::needUpgrade = 1;
                        last;
                    }
                    push( @foundClients, $id );
                    $writtenState{ $id } = $state;
                }
            }
            unless( $Plugins::SqueezeDSP::Plugin::needUpgrade ) {
                for my $c (@clientIDs) {
                    my $ok = 0;
                    for my $cc (@foundClients) {
                        if( $c eq $cc ) {
                            $ok = 1;
                            last;
                        }
                    }
                    unless( $ok ) {
                        $upgradeReason = "Client $c was not yet registered" unless $Plugins::SqueezeDSP::Plugin::needUpgrade;
                        $Plugins::SqueezeDSP::Plugin::needUpgrade = 1;
                        Plugins::SqueezeDSP::Utils::debug ("Client $c was not yet registered" );
                        push( @foundClients, $c );
                        last;
                    }
                    # The DSP was switched, or the player now takes other formats
                    my $state = clientState( Slim::Player::Client::getClient($c) );
                    if( $state ne $writtenState{$c} ) {
                        $upgradeReason = "Client $c changed from $writtenState{$c} to $state";
                        $Plugins::SqueezeDSP::Plugin::needUpgrade = 1;
                        last;
                    }
                }
            }
        }
    } else {
        Plugins::SqueezeDSP::Utils::debug ("Config Not found, new one created" );
        $upgradeReason = "New configuration" unless $Plugins::SqueezeDSP::Plugin::needUpgrade;
        $Plugins::SqueezeDSP::Plugin::needUpgrade = 1;
        @foundClients = @clientIDs;
    }

    # A player listed twice would have its rules loaded twice, so write it once
    my %seen;
    my @once = grep { !$seen{ lc $_ }++ } @foundClients;
    if( @once < @foundClients ) {
        $upgradeReason = "Client listed twice" unless $Plugins::SqueezeDSP::Plugin::needUpgrade;
        $Plugins::SqueezeDSP::Plugin::needUpgrade = 1;
        @foundClients = @once;
    }

    upgradePrefs( @foundClients );
    return unless $Plugins::SqueezeDSP::Plugin::needUpgrade;

    Plugins::SqueezeDSP::Utils::debug( "Need to rewrite " . $Plugins::SqueezeDSP::Plugin::configPath . " (" .$upgradeReason . ")" );
    # Written in full to a temporary file, then renamed, so a half-written conf is never read
    my $path = $Plugins::SqueezeDSP::Plugin::configPath;
    my $tmp  = "$path.$$." . ++$_confWrites;
    open( my $out, '>', $tmp ) || do {
        Plugins::SqueezeDSP::Utils::fatal( $client, undef, "Can't write to $tmp" );
        return;
    };

    my $now = localtime;
    print $out "# Modified by $Plugins::SqueezeDSP::Plugin::thisapp, $now: $upgradeReason\n";
    foreach ( @origLines ) {
        print $out $_ if m/# Modified by $Plugins::SqueezeDSP::Plugin::thisapp/i;
    }
    print $out "\n";

	foreach my $clientID ( @foundClients ) {
		# LMS does not know which formats an absent player takes, so leave it out. It is not
		# registered then, and gets its rules when it connects.
		my $client = Slim::Player::Client::getClient($clientID);
		next unless defined($client);

		my $state = clientState($client);
		print $out "# #$Plugins::SqueezeDSP::Plugin::confBegin#rev:$Plugins::SqueezeDSP::Plugin::myconfigrevision#client:$clientID#state:$state# ***** BEGIN AUTOMATICALLY GENERATED SECTION - DO NOT EDIT ****\n";

		# No rules with the DSP off: LMS then plays as if the plugin were absent. Otherwise every format the
		# player takes, as the user can choose one, and a sync group needs one that they all take
		my @formats = $state eq STATE_OFF ? () : split( /_/, $state );

		# Generate and print a template for each format
		foreach my $fmt (@formats) {
			my $t = template($clientID, $fmt);
			print $out $t;
			print $out "\n";
		}
		
		print $out "# #$Plugins::SqueezeDSP::Plugin::confEnd#client:$clientID# ***** END AUTOMATICALLY GENERATED SECTION - DO NOT EDIT *****\n";
		print $out "\n";
	}

    # Check that it was written in full, then put it in place
    if( !close( $out ) || !-s $tmp ) {
        Plugins::SqueezeDSP::Utils::fatal( $client, undef, "Config file could not be written in full" );
        unlink $tmp;
        return;
    }
    rename( $tmp, $path ) || do {
        Plugins::SqueezeDSP::Utils::fatal( $client, undef, "Can't replace $path: $!" );
        unlink $tmp;
        return;
    };

    # Optionally set permissions so the file can be manually edited
    chmod 0666, $path;   # or 0644 for owner‑only write

    $Plugins::SqueezeDSP::Plugin::needUpgrade = 0;
    Plugins::SqueezeDSP::Utils::debug( "Reload Conversion Tables" );
    reloadOwnRules();

}

# What a connected player's section is written for
sub clientState {
    my $client = shift;
    my $settings = Plugins::SqueezeDSP::Utils::LoadJSONFile( Plugins::SqueezeDSP::Utils::getPrefFile($client) ) || {};
    return STATE_OFF unless ( $settings->{Client}->{Bypass} // '' ) eq '0';
    my %template = ( flc => 'FLAC', wav => 'WAV', pcm => 'PCM', mp3 => 'MP3' );
    return join( '_', map { $template{$_} } Plugins::SqueezeDSP::Output::playerFormats($client) );
}

# Whether the DSP is on for what this player plays. A sync group uses its master's setting
sub isOn {
    my $client = shift;
    return clientState( $client->master() ) ne STATE_OFF;
}

sub _isOurs {
    my $command = shift;
    return defined $command && index( $command, "[$Plugins::SqueezeDSP::Plugin::convolver]" ) >= 0;
}

# LMS's own rules stay in place for players with the DSP off. getConvertCommand2, which picks the rule for a
# stream, could choose them for the other players too: by the order of the player's formats, "Prefer native
# format" or a bitrate limit. So where a player has our rule for a source, LMS is offered only our rules.
my $origGetConvert;
sub installRuleHook {
    return if $origGetConvert;
    reloadOwnRules();    # LMS has loaded our rules with its own
    $origGetConvert = Slim::Player::TranscodingHelper->can('getConvertCommand2');
    unless( $origGetConvert ) {
        $Plugins::SqueezeDSP::Plugin::log->error("getConvertCommand2 not found, LMS may play some sources without the DSP");
        return;
    }
    no strict 'refs';
    no warnings 'redefine';
    *{'Slim::Player::TranscodingHelper::getConvertCommand2'} = sub {
        # Use an edited conf from the next stream on, without a restart
        reloadOwnRules() if _confStamp() ne $_loadedConf;

        my ( $song, $type, $streamModes, $need, $want, $formatOverride, $rateOverride ) = @_;
        my $client = ( !$formatOverride && ref $song eq 'Slim::Player::Song' ) ? $song->master() : undef;
        return $origGetConvert->(@_) unless $client;

        $type ||= Slim::Music::Info::contentType( $song->currentTrack() );
        my $format = _ourFormat( $client, $type );
        unless( $format ) {
            Plugins::SqueezeDSP::Output::forget($client);
            return $origGetConvert->(@_);
        }

        # $need is passed as a copy, because LMS adds to it
        # Put our rules in the table, and take the others for this source and format out, for this one call
        my $table        = \%Slim::Player::TranscodingHelper::commandTable;
        my $capabilities = \%Slim::Player::TranscodingHelper::capabilities;
        my $id           = $client->id();
        my $model        = $client->model();
        my $ours         = "$type-$format-*-$id";
        my ( %hidden, %hiddenCapabilities );
        for my $profile ( "$type-$type-transcode-*", "$type-$format-$model-$id", "$type-$format-$model-*", "$type-$format-*-*", $ours, map { "$ours-$_" } 1 .. 9 ) {
            $hidden{$profile}             = delete $table->{$profile}        if exists $table->{$profile};
            $hiddenCapabilities{$profile} = delete $capabilities->{$profile} if exists $capabilities->{$profile};
        }
        my @lent = grep { exists $_ourRules{$_} } $ours, map { "$ours-$_" } 1 .. 9;
        for my $profile ( @lent ) {
            $table->{$profile}        = $_ourRules{$profile};
            $capabilities->{$profile} = $capabilities->{ _ownName($profile) };
        }
        _fillSpottyRule($client) if $type eq 'spt' && @lent;
        my ( $transcoder, $error ) = eval { $origGetConvert->( $song, $type, $streamModes, [ @{ $need || [] } ], $want, $format, $rateOverride ) };
        my $failed = $@;
        delete @$table{ @lent };
        delete @$capabilities{ @lent };
        @$table{ keys %hidden }                    = values %hidden;
        @$capabilities{ keys %hiddenCapabilities } = values %hiddenCapabilities;
        # LMS looks the capabilities up again by this name when it builds the command line
        $transcoder->{profile} = _ownName( $transcoder->{profile} ) if $transcoder;
        die $failed if $failed;

        # None of our rules can take this stream, such as remote DSD. Better played without the DSP than not at all
        if( !$transcoder && !@{ $need || [] } && !_otherFormatToTry( $client, $song, $type ) ) {
            Plugins::SqueezeDSP::Output::forget($client);
            ( $transcoder, $error ) = $origGetConvert->(@_);
            $Plugins::SqueezeDSP::Plugin::log->warn("No DSP rule can take this $type stream, so it plays without the DSP") if $transcoder;
        }

        return wantarray ? ( $transcoder, $error ) : $transcoder;
    };
}

# Spotty writes its login folder, program name and options into the spt rules in LMS's table before each track. Ours are
# not there then, so have it do so again while they are. Without its login, Spotty sends no audio
sub _fillSpottyRule {
    my $client = shift;
    return unless Plugins::Spotty::Plugin->can('updateTranscodingTable');
    eval { Plugins::Spotty::Plugin->updateTranscodingTable($client); 1 }
        or $Plugins::SqueezeDSP::Plugin::log->warn("Spotty could not fill in our rule, its tracks may be silent: $@");
}

# LMS can unpack some remote streams, such as mp4 to aac, and asks again with that format if it gets no rule
sub _otherFormatToTry {
    my ( $client, $song, $type ) = @_;
    my $track = $song->currentTrack();
    return 0 unless $track->can('processors') && $type eq ( Slim::Music::Info::contentType($track) // '' );
    return scalar grep { $_ ne $type && _ourFormat( $client, $_ ) } keys %{ $track->processors() || {} };
}

# The chosen format, or else the best one, that we have a rule for and the whole sync group takes; or undef. With the
# DSP off there is none.
sub _ourFormat {
    my ( $client, $type ) = @_;
    my $id = $client->id();
    my @ours = grep { exists $_ourRules{"$type-$_-*-$id"} } Plugins::SqueezeDSP::Output::preference($client);
    return unless @ours;
    my %takes = map { $_ => 1 } Plugins::SqueezeDSP::Output::groupFormats($client);
    return ( grep { $takes{$_} } @ours )[0];
}

# A sync group plays one stream, made by its master's rules. Logged, not changed
sub warnMixedSync {
    my $client = shift;
    return unless $client->isSynced(1);
    my $master  = $client->master();
    my $isOn    = clientState($master) ne STATE_OFF;
    my @differ  = grep { ( clientState($_) ne STATE_OFF ) != $isOn } $client->syncGroupActiveMembers();
    return unless @differ;
    $Plugins::SqueezeDSP::Plugin::log->warn( "Sync group: DSP is " . ( $isOn ? 'on' : 'off' ) . " for all, as set for "
        . $master->name . ", although set differently for " . join( ', ', map { $_->name } @differ ) );
}

# Changes when the conf is saved, by us or by hand
sub _confStamp {
    my @stat = stat( $Plugins::SqueezeDSP::Plugin::configPath // '' );
    return @stat ? "$stat[9] $stat[7]" : '';
}

# The name our rule's capabilities are kept under, which no other plugin uses
sub _ownName { return "SqueezeDSP:$_[0]" }

# Loads our rules from the conf, and keeps them out of LMS's table. Other plugins change that table: C-3PO gives a
# player its own copy of LMS's rules when it connects, but not where it finds a rule for that player already. Ours
# would stop it, and with the DSP switched off later the player would have no rule at all.
# loadConversionTables only ever adds, so load into empty tables and then put back what was there
sub reloadOwnRules {
    $_loadedConf = _confStamp();
    my $commands     = \%Slim::Player::TranscodingHelper::commandTable;
    my $capabilities = \%Slim::Player::TranscodingHelper::capabilities;

    my %otherCommands     = map { $_ => $commands->{$_} } grep { !_isOurs( $commands->{$_} ) } keys %$commands;
    my %otherCapabilities = map { $_ => $capabilities->{$_} } grep { exists $otherCommands{$_} } keys %$capabilities;

    %$commands     = ();
    %$capabilities = ();
    Slim::Player::TranscodingHelper::loadConversionTables();

    %_ourRules = map { $_ => $commands->{$_} } grep { _isOurs( $commands->{$_} ) } keys %$commands;
    my %ourCapabilities = map { _ownName($_) => $capabilities->{$_} } keys %_ourRules;

    %$commands     = ();
    %$capabilities = %ourCapabilities;
    @$commands{ keys %otherCommands }         = values %otherCommands;
    @$capabilities{ keys %otherCapabilities } = values %otherCapabilities;
}

# Going to run this each time the server starts and update revision number for each active client
sub upgradePrefs
{
	# Going to run this each time the server starts and update revision number for each active client
	# 
	my (  @clientIDs ) = @_;
	$Plugins::SqueezeDSP::Plugin::revision;
		
	foreach my $clientID ( @clientIDs )
	{
		Plugins::SqueezeDSP::Utils::debug( "client " . $clientID );
		my $client = Slim::Player::Client::getClient( $clientID );
	# Check IMMEDIATELY after getClient()
    unless (defined($client)) 
		{  # Or if (not defined $client) {
        Plugins::SqueezeDSP::Utils::debug( "$clientID is not connected" );
        next; # Skip to the next client ID
    	}	
		# Check the current and previous installed versions of the plugin,
		# in case we need to upgrade the prefs store (for this client)
		
		my $myJSONFile = Plugins::SqueezeDSP::Utils::getPrefFile( $client );
		
		unless( -f $myJSONFile )
		{
			#create default file if it does not exist
			Plugins::SqueezeDSP::Utils::debug( $client,  "Player Config File $myJSONFile not found. Creating" );
			#need to create file first
			my $myDefault = my $myDefault = {
				Client     => { Bypass => "1" },
				ClientName => "",
				Revision   => 0
			};
			Plugins::SqueezeDSP::Utils::SaveJSONFile ($myDefault, $myJSONFile );
			#Plugins::SqueezeDSP::Utils::defaultPrefs( $client );
		}

		my $myConfig = Plugins::SqueezeDSP::Utils::LoadJSONFile ($myJSONFile);
		Plugins::SqueezeDSP::Utils::debug ( $clientID . " Config File " . $myJSONFile . " loaded" );
		my $prevrev = $myConfig->{Client}->{Version};
	
		#Now touch the version numbers	
		if( defined( $client ) )
		{
			if ( $prevrev eq $Plugins::SqueezeDSP::Plugin::revision )
			{
				Plugins::SqueezeDSP::Utils::debug ( "upgrade from " . $prevrev . " not required " )	;
			}
		
			else   
			{
				Plugins::SqueezeDSP::Utils::debug( "upgrade from " . $prevrev . " to " . $Plugins::SqueezeDSP::Plugin::revision );
				Plugins::SqueezeDSP::Utils::setPref( $client, "Version", $Plugins::SqueezeDSP::Plugin::revision );
			
			}
		}
	}
}


# find the appropriate template depending on client type
sub template {
    my ($clientID, $format) = @_;

    # Choose the template based on the requested format
    my $build = Plugins::SqueezeDSP::TemplateConfig->can("template_$format")
        or die "SqueezeDSP: no transcoding template for $format";
    my $template = $build->();

    # Substitute placeholders (same as before)
    my $pipeout;
    my $pipenul;
    if (Slim::Utils::OSDetect::OS() eq 'win') {
        $pipeout = '#PIPE#';
        $pipenul = '';
    } else {
        $pipeout = '/dev/fd/4';
        $pipenul = '4>&1 1>/dev/null';
    }
    
    $template =~ s/\$CONVAPP\$/$Plugins::SqueezeDSP::Plugin::convolver/g;
    $template =~ s/\$CLIENTID\$/$clientID/g;
    $template =~ s/\$PIPEOUT\$/$pipeout/g;
    $template =~ s/\$PIPENUL\$/$pipenul/g;
    
    return $template;
}

1;
